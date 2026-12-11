// Hero scene: a rotating Mars and a small spacecraft whose fading exhaust trail
// traces a "J" and an "S" around the planet. three.js r160 (MIT), loaded from ./vendor.
import * as THREE from 'three';
import { RoomEnvironment } from './vendor/RoomEnvironment.js';

const canvas = document.getElementById('space');
const hero = canvas.closest('.hero');
const copy = document.getElementById('heroCopy');
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

let renderer = null;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
} catch (e) {
  console.warn('WebGL is not available; showing the still image instead.', e);
}

function init() {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;

  const scene = new THREE.Scene();
  const BASE_Z = 9;
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 400);
  camera.position.set(0, 0, BASE_Z);

  // ---------- light ----------
  const sunDir = new THREE.Vector3(-0.84, 0.3, 0.45).normalize();
  const sun = new THREE.DirectionalLight(0xfff1e0, 3.4);
  sun.position.copy(sunDir).multiplyScalar(30);
  scene.add(sun);
  scene.add(new THREE.AmbientLight(0x3a4a78, 0.05));
  const rim = new THREE.DirectionalLight(0x6f8cff, 0.45);
  rim.position.set(8, -3, -8);
  scene.add(rim);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(renderer), 0.04).texture;

  // everything around the planet lives in one group, scaled and placed per screen size
  const sys = new THREE.Group();
  scene.add(sys);

  // ---------- Mars: surface baked once on the GPU ----------
  const small = Math.min(window.innerWidth, window.innerHeight) < 700;
  const TW = small ? 1024 : 2048;
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const rtOpts = {
    generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping, wrapT: THREE.ClampToEdgeWrapping, depthBuffer: false, anisotropy: aniso,
  };
  const colorRT = new THREE.WebGLRenderTarget(TW, TW / 2, { ...rtOpts, type: THREE.UnsignedByteType, colorSpace: THREE.SRGBColorSpace });
  const ext = renderer.extensions;
  const halfOK = renderer.capabilities.isWebGL2 ? ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float') : false;
  const heightRT = new THREE.WebGLRenderTarget(TW, TW / 2, { ...rtOpts, type: halfOK ? THREE.HalfFloatType : THREE.UnsignedByteType });
  const bakeMat = new THREE.ShaderMaterial({
    uniforms: { uMode: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: NOISE_GLSL + MARS_GLSL,
    depthTest: false, depthWrite: false,
  });
  const bakeScene = new THREE.Scene();
  bakeScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), bakeMat));
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  renderer.setRenderTarget(colorRT); renderer.render(bakeScene, ortho);
  bakeMat.uniforms.uMode.value = 1;
  renderer.setRenderTarget(heightRT); renderer.render(bakeScene, ortho);
  renderer.setRenderTarget(null);
  bakeMat.dispose();

  const mars = new THREE.Mesh(
    new THREE.SphereGeometry(1, 160, 112),
    new THREE.MeshStandardMaterial({ map: colorRT.texture, bumpMap: heightRT.texture, bumpScale: 0.022, roughness: 0.94, metalness: 0 })
  );
  const tilt = new THREE.Group();
  tilt.rotation.set(0.32, 0, 0.36);
  tilt.add(mars);
  sys.add(tilt);

  const atmoVert = 'varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }';
  const sunV = { value: new THREE.Vector3() };
  const rimShell = new THREE.Mesh(new THREE.SphereGeometry(1.004, 128, 96), new THREE.ShaderMaterial({
    uniforms: { uSun: sunV }, vertexShader: atmoVert,
    fragmentShader: `uniform vec3 uSun; varying vec3 vN; varying vec3 vV;
      void main(){
        float f = 1.0 - max(dot(vN, vV), 0.0);
        float l = dot(vN, uSun);
        float lit = smoothstep(-0.3, 0.55, l);
        vec3 col = mix(vec3(0.38, 0.55, 1.0), vec3(1.0, 0.6, 0.4), smoothstep(-0.05, 0.45, l));
        gl_FragColor = vec4(col * pow(f, 3.2) * lit * 1.25, 1.0);
      }`,
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
  }));
  sys.add(rimShell);
  const halo = new THREE.Mesh(new THREE.SphereGeometry(1.11, 96, 72), new THREE.ShaderMaterial({
    uniforms: { uSun: sunV }, vertexShader: atmoVert,
    fragmentShader: `uniform vec3 uSun; varying vec3 vN; varying vec3 vV;
      void main(){
        float d = clamp(-dot(vN, vV) / 0.43, 0.0, 1.0);
        float lit = smoothstep(-0.45, 0.6, dot(vN, uSun));
        vec3 col = mix(vec3(0.3, 0.42, 0.95), vec3(1.0, 0.5, 0.3), smoothstep(-0.1, 0.5, dot(vN, uSun)));
        gl_FragColor = vec4(col * pow(d, 2.6) * lit * 0.55, 1.0);
      }`,
    side: THREE.BackSide, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
  }));
  sys.add(halo);

  // ---------- stars ----------
  {
    const N = 1400, pos = new Float32Array(N * 3), size = new Float32Array(N), col = new Float32Array(N * 3), ph = new Float32Array(N);
    let seed = 12345;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < N; i++) {
      pos[i * 3] = (rnd() * 2 - 1) * 75; pos[i * 3 + 1] = (rnd() * 2 - 1) * 45; pos[i * 3 + 2] = -70 - rnd() * 60;
      const b = Math.pow(rnd(), 3.2);
      size[i] = 0.7 + b * 2.2;
      const w = rnd();
      const c = w < 0.12 ? [1.0, 0.86, 0.72] : w < 0.3 ? [0.75, 0.84, 1.0] : [1, 1, 1];
      const k = 0.25 + 0.75 * b;
      col.set([c[0] * k, c[1] * k, c[2] * k], i * 3);
      ph[i] = rnd() * 6.283;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    g.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aPh', new THREE.BufferAttribute(ph, 1));
    var starMat = new THREE.ShaderMaterial({
      uniforms: { uPR: { value: renderer.getPixelRatio() }, uTime: { value: 0 } },
      vertexShader: `attribute float aSize; attribute vec3 aCol; attribute float aPh; uniform float uPR; uniform float uTime; varying vec3 vC;
        void main(){ vC = aCol * (0.86 + 0.14 * sin(uTime * (0.6 + fract(aPh) * 1.4) + aPh)); gl_PointSize = aSize * uPR; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying vec3 vC; void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; if (d > 1.0) discard; gl_FragColor = vec4(vC * pow(1.0 - d, 1.8), 1.0); }`,
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
    });
    scene.add(new THREE.Points(g, starMat));
  }

  // ---------- spacecraft ----------
  const SHIP = 0.28;
  const ship = makeShip(envTex);
  ship.scale.setScalar(SHIP);
  sys.add(ship);

  // ---------- flight path: J on the left, S on the right, joined behind the planet ----------
  // Letters are built from arcs and lines in the plane z = ZL (just in front of the planet);
  // the links between them pass behind the planet, where it hides them.
  const ZL = 0.95, pts = [], ink = [];
  let writing = 1;
  const P = (x, y, z) => { pts.push(new THREE.Vector3(x, y, z)); ink.push(writing); };
  const arc = (cx, cy, rx, ry, a0, a1, n, z = ZL) => {
    for (let i = 0; i <= n; i++) { const a = THREE.MathUtils.degToRad(a0 + (a1 - a0) * (i / n)); P(cx + rx * Math.cos(a), cy + ry * Math.sin(a), z); }
  };
  // J, written top to bottom: stem, then a hook that curls up on the left
  const JX = -1.48, JT = 0.97, JB = -0.4, JR = 0.38;
  for (let i = 0; i < 10; i++) P(JX, JT + (JB - JT) * (i / 10), ZL);
  arc(JX - JR, JB, JR, JR, 0, -196, 14);
  const J_END = pts.length - 1;
  // link: up and right behind the faded stem, then behind the planet to the lower right
  writing = 0;
  P(-2.1, 0.12, 0.82); P(-1.85, 0.42, 0.52); P(-1.47, 0.52, 0.08); P(-1.06, 0.43, -0.36);
  P(-0.6, 0.25, -0.86); P(0.05, 0.02, -1.15); P(0.62, -0.12, -0.9); P(0.98, -0.22, -0.3); P(1.13, -0.36, 0.32);
  // S, written from its lower end up: lower bowl, spine, upper bowl, ending at the top-right tip
  writing = 1;
  const SX = 1.74, D = 0.06, CT = 0.57, CB = -0.364;
  arc(SX + D, CB, 0.52, 0.44, -150, 70, 18);
  arc(SX - D, CT, 0.47, 0.4, 250, 20, 18);
  const S_END = pts.length - 1;
  // link: round the right side of the S, under it and the planet, behind, out at the top left into the J
  writing = 0;
  P(2.3, 0.36, 0.93); P(2.5, -0.26, 0.9); P(2.43, -0.84, 0.8); P(2.06, -1.12, 0.7); P(1.45, -1.18, 0.55);
  P(0.86, -1.15, 0.2); P(0.34, -1.05, -0.36); P(-0.15, -0.85, -0.76); P(-0.5, -0.2, -0.96); P(-0.66, 0.45, -0.7);
  P(-0.82, 0.82, -0.14); P(-1.1, 1.13, 0.45); P(-1.36, 1.16, 0.85);
  const curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
  curve.arcLengthDivisions = 4000;
  curve.updateArcLengths();
  const LEN = curve.getLength();
  const NS = 4096, lutP = new Float32Array(NS * 3), lutT = new Float32Array(NS * 3);
  for (let i = 0; i < NS; i++) {
    const u = i / NS, p = curve.getPointAt(u), t = curve.getTangentAt(u);
    lutP[i * 3] = p.x; lutP[i * 3 + 1] = p.y; lutP[i * 3 + 2] = p.z;
    lutT[i * 3] = t.x; lutT[i * 3 + 1] = t.y; lutT[i * 3 + 2] = t.z;
  }
  // how strongly each stretch of the path is "written": 1 on the letters, 0 on the links (smoothed)
  const lutI = new Float32Array(NS), rawI = new Float32Array(NS), NC = pts.length;
  for (let i = 0; i < NS; i++) {
    const t = curve.getUtoTmapping(i / NS) * NC, k = Math.floor(t) % NC, w = t - Math.floor(t);
    rawI[i] = ink[k] + (ink[(k + 1) % NC] - ink[k]) * w;
  }
  const KW = Math.round((0.3 / LEN) * NS);
  for (let i = 0; i < NS; i++) { let a = 0; for (let j = -KW; j <= KW; j++) a += rawI[(i + j + NS) % NS]; lutI[i] = a / (2 * KW + 1); }
  const inkAt = (s) => { let f = (s / LEN) % 1; if (f < 0) f += 1; f *= NS; const i0 = Math.floor(f) % NS; return lutI[i0] + (lutI[(i0 + 1) % NS] - lutI[i0]) * (f - Math.floor(f)); };
  const sampleAt = (s, op, ot) => {
    let f = (s / LEN) % 1; if (f < 0) f += 1; f *= NS;
    const i0 = Math.floor(f) % NS, i1 = (i0 + 1) % NS, a = f - Math.floor(f);
    op.set(lutP[i0 * 3] + (lutP[i1 * 3] - lutP[i0 * 3]) * a, lutP[i0 * 3 + 1] + (lutP[i1 * 3 + 1] - lutP[i0 * 3 + 1]) * a, lutP[i0 * 3 + 2] + (lutP[i1 * 3 + 2] - lutP[i0 * 3 + 2]) * a);
    if (ot) ot.set(lutT[i0 * 3] + (lutT[i1 * 3] - lutT[i0 * 3]) * a, lutT[i0 * 3 + 1] + (lutT[i1 * 3 + 1] - lutT[i0 * 3 + 1]) * a, lutT[i0 * 3 + 2] + (lutT[i1 * 3 + 2] - lutT[i0 * 3 + 2]) * a).normalize();
  };
  const SPEED = 1.0; // path units per second
  // arc length at the end of the J's hook (control point JN), used for the still frame
  const lens = curve.getLengths(NC * 16), sS = lens[S_END * 16];

  // ---------- luminous trail (a camera-facing ribbon that fades) ----------
  // still frame (reduced motion): the whole J and S at once, with a gentle fade
  const TM = reduce ? 420 : 260, TRAIL = reduce ? sS - 0.2 : 3.0, HALF_W = 0.07;
  const trailPos = new Float32Array(TM * 2 * 3), trailUv = new Float32Array(TM * 2 * 2), trailInk = new Float32Array(TM * 2), trailIdx = [];
  for (let i = 0; i < TM; i++) {
    trailUv.set([i / (TM - 1), 0, i / (TM - 1), 1], i * 4);
    if (i < TM - 1) { const a = i * 2; trailIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const trailGeo = new THREE.BufferGeometry();
  trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3).setUsage(THREE.DynamicDrawUsage));
  trailGeo.setAttribute('uv', new THREE.BufferAttribute(trailUv, 2));
  trailGeo.setAttribute('aInk', new THREE.BufferAttribute(trailInk, 1).setUsage(THREE.DynamicDrawUsage));
  trailGeo.setIndex(trailIdx);
  const trail = new THREE.Mesh(trailGeo, new THREE.ShaderMaterial({
    vertexShader: 'attribute float aInk; varying vec2 vUv; varying float vInk; void main(){ vUv = uv; vInk = aInk; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    uniforms: { uFade: { value: reduce ? 0.3 : 1.7 } },
    fragmentShader: `uniform float uFade; varying vec2 vUv; varying float vInk;
      void main(){
        float x = abs(vUv.y * 2.0 - 1.0);
        float fade = pow(1.0 - vUv.x, uFade) * smoothstep(0.0, 0.04, vUv.x);
        float core = exp(-pow(x / 0.11, 2.0));
        float glow = exp(-pow(x / 0.42, 2.0)) * 0.34 + exp(-pow(x / 0.85, 2.0)) * 0.1;
        vec3 col = mix(vec3(1.0, 0.9, 0.74), vec3(1.0, 0.56, 0.32), smoothstep(0.0, 0.7, vUv.x));
        gl_FragColor = vec4(col * (core + glow) * fade * mix(0.16, 1.0, vInk), 1.0);
      }`,
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide,
  }));
  trail.frustumCulled = false;
  sys.add(trail);

  // ---------- exhaust: particles computed from time, so motion stays smooth at any frame rate ----------
  const RATE = 180, LIFE = 0.9, NP = Math.ceil(RATE * LIFE) + 8;
  const pPos = new Float32Array(NP * 3), pAge = new Float32Array(NP), pSeed = new Float32Array(NP);
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3).setUsage(THREE.DynamicDrawUsage));
  pGeo.setAttribute('aAge', new THREE.BufferAttribute(pAge, 1).setUsage(THREE.DynamicDrawUsage));
  pGeo.setAttribute('aSeed', new THREE.BufferAttribute(pSeed, 1).setUsage(THREE.DynamicDrawUsage));
  const pMat = new THREE.ShaderMaterial({
    uniforms: { uScale: { value: 1 }, uSize: { value: 0.05 } },
    vertexShader: `attribute float aAge; attribute float aSeed; uniform float uScale; uniform float uSize; varying float vAge; varying float vSeed;
      void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
        gl_PointSize = uSize * (0.35 + 1.6 * aAge) * (0.75 + 0.5 * aSeed) * uScale / max(0.001, -mv.z); vAge = aAge; vSeed = aSeed; }`,
    fragmentShader: `varying float vAge; varying float vSeed;
      void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; if (d > 1.0) discard;
        float soft = pow(1.0 - d, 1.7);
        vec3 col = mix(vec3(1.0, 0.93, 0.8), vec3(1.0, 0.5, 0.18), smoothstep(0.02, 0.24, vAge));
        col = mix(col, vec3(0.5, 0.56, 0.72), smoothstep(0.32, 0.8, vAge));
        float a = soft * (1.0 - vAge) * mix(0.95, 0.16, smoothstep(0.12, 0.65, vAge));
        gl_FragColor = vec4(col * a, 1.0); }`,
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
  });
  const puffs = new THREE.Points(pGeo, pMat);
  puffs.frustumCulled = false;
  sys.add(puffs);
  const hash = (n) => { let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16; return (h >>> 0) / 4294967296; };

  // ---------- layout: the whole system sits centred under the hero text, as large as fits ----------
  const SUB = 8, ext3 = [];
  for (let i = 0; i < NS; i += SUB) ext3.push(lutP[i * 3], lutP[i * 3 + 1], lutP[i * 3 + 2]);
  for (let i = 0; i < 64; i++) { const a = (i / 64) * Math.PI * 2; ext3.push(Math.cos(a) * 1.06, Math.sin(a) * 1.06, 0); }
  const MARGIN = 0.17; // ship half-length plus glow, in planet radii
  let viewH = 1, viewW = 1, pxW = 1;
  function layout() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    const hh = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * BASE_Z, hw = hh * camera.aspect;
    viewH = hh; viewW = hw; pxW = (2 * hh) / h;
    let bottom = 0;
    for (const c of copy.children) bottom = Math.max(bottom, copy.offsetTop + c.offsetTop + c.offsetHeight);
    const top = bottom + Math.max(14, h * 0.025), bot = h - Math.max(30, h * 0.05);
    const availH = Math.max(h * 0.28, bot - top) * pxW, availW = w * (w < 700 ? 0.97 : 0.86) * pxW;
    const tx = 0, ty = hh - ((top + Math.max(top + h * 0.28, bot)) / 2) * pxW;
    // fit the projected path (with perspective) into the free area: a few fixed-point steps
    let S = 1, X0 = 0, Y0 = 0;
    for (let it = 0; it < 5; it++) {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (let i = 0; i < ext3.length; i += 3) {
        const Z = S * ext3[i + 2], f = BASE_Z / (BASE_Z - Z);
        const X = (X0 + S * ext3[i]) * f, Y = (Y0 + S * ext3[i + 1]) * f, m = S * MARGIN * f;
        x0 = Math.min(x0, X - m); x1 = Math.max(x1, X + m); y0 = Math.min(y0, Y - m); y1 = Math.max(y1, Y + m);
      }
      const k = Math.min(availW / (x1 - x0), availH / (y1 - y0));
      S *= k; X0 = X0 * k + tx - ((x0 + x1) / 2) * k; Y0 = Y0 * k + ty - ((y0 + y1) / 2) * k;
    }
    sys.position.set(X0, Y0, 0);
    sys.scale.setScalar(S);
    pMat.uniforms.uSize.value = 0.042 * S;
    pMat.uniforms.uScale.value = (renderer.domElement.height / 2) / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    starMat.uniforms.uPR.value = renderer.getPixelRatio();
  }

  // ---------- per-frame update ----------
  const tmpP = new THREE.Vector3(), tmpT = new THREE.Vector3(), tA = new THREE.Vector3(), tB = new THREE.Vector3();
  const camLocal = new THREE.Vector3(), dorsal = new THREE.Vector3(), side = new THREE.Vector3(), kv = new THREE.Vector3();
  const basis = new THREE.Matrix4(), qT = new THREE.Quaternion(), view = new THREE.Vector3();
  const b1 = new THREE.Vector3(), b2 = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  let firstPose = true, mx = 0, my = 0, cx = 0, cy = 0, scrollP = 0;

  function update(t, dt) {
    mars.rotation.y = t * 0.03;
    starMat.uniforms.uTime.value = t;

    // camera: gentle pointer parallax and a dolly as the page scrolls
    cx += (mx * 0.22 - cx) * Math.min(1, dt * 2.5);
    cy += (my * 0.14 - cy) * Math.min(1, dt * 2.5);
    const e = scrollP * scrollP * (3 - 2 * scrollP);
    camera.position.set(cx, cy - e * viewH * 0.62, BASE_Z * (1 - 0.1 * e));
    camera.updateMatrixWorld();
    sys.updateMatrixWorld();
    sunV.value.copy(sunDir).transformDirection(camera.matrixWorldInverse);
    camLocal.copy(camera.position);
    sys.worldToLocal(camLocal);

    // ship pose
    const s = t * SPEED;
    sampleAt(s, tmpP, tmpT);
    sampleAt(s - 0.06, tA, b1); sampleAt(s + 0.06, tB, b2);
    kv.subVectors(b2, b1).divideScalar(0.12);
    dorsal.subVectors(camLocal, tmpP).normalize();
    dorsal.addScaledVector(tmpT, -dorsal.dot(tmpT)).normalize();
    kv.addScaledVector(tmpT, -kv.dot(tmpT));
    const k = kv.length();
    if (k > 1e-4) { dorsal.lerp(kv.divideScalar(k), Math.min(0.5, k * 0.16)); dorsal.addScaledVector(tmpT, -dorsal.dot(tmpT)).normalize(); }
    side.crossVectors(tmpT, dorsal).normalize();
    basis.makeBasis(side, tmpT, dorsal);
    qT.setFromRotationMatrix(basis);
    if (firstPose) { ship.quaternion.copy(qT); firstPose = false; } else ship.quaternion.slerp(qT, 1 - Math.exp(-dt * 9));
    ship.position.copy(tmpP);
    const fl = 1 + 0.12 * Math.sin(t * 47) + 0.08 * Math.sin(t * 71 + 1.7) + 0.05 * Math.sin(t * 113 + 0.6);
    ship.userData.glow.scale.setScalar(0.62 * fl);
    ship.userData.flame.scale.set(1, fl, 1);

    // trail from the nozzle backwards along the path
    const head = s - 0.5 * SHIP;
    for (let i = 0; i < TM; i++) {
      sampleAt(head - (i / (TM - 1)) * TRAIL, tA, tB);
      view.subVectors(camLocal, tA).normalize();
      const ki = inkAt(head - (i / (TM - 1)) * TRAIL);
      trailInk[i * 2] = trailInk[i * 2 + 1] = ki;
      side.crossVectors(tB, view).normalize().multiplyScalar(HALF_W * (1 - 0.55 * i / (TM - 1)) * (0.5 + 0.5 * ki));
      trailPos[i * 6] = tA.x + side.x; trailPos[i * 6 + 1] = tA.y + side.y; trailPos[i * 6 + 2] = tA.z + side.z;
      trailPos[i * 6 + 3] = tA.x - side.x; trailPos[i * 6 + 4] = tA.y - side.y; trailPos[i * 6 + 5] = tA.z - side.z;
    }
    trailGeo.attributes.position.needsUpdate = true;
    trailGeo.attributes.aInk.needsUpdate = true;

    // exhaust puffs
    let n = 0;
    for (let j = Math.ceil((t - LIFE) * RATE), e = Math.floor(t * RATE); j <= e && n < NP; j++) {
      const te = j / RATE, age = t - te, life = 0.4 + 0.48 * hash(j * 5 + 1);
      if (age < 0 || age > life) continue;
      sampleAt(te * SPEED, tA, tB);
      b1.crossVectors(tB, up); if (b1.lengthSq() < 1e-6) b1.set(1, 0, 0); b1.normalize();
      b2.crossVectors(tB, b1).normalize();
      const back = SPEED * (0.24 + 0.3 * hash(j * 5 + 2)), sp = SPEED * 0.2;
      const r1 = hash(j * 5 + 3) - 0.5, r2 = hash(j * 5 + 4) - 0.5, m = (1 - Math.exp(-2.4 * age)) / 2.4;
      const nz = 0.5 * SHIP;
      pPos[n * 3] = tA.x - tB.x * nz + (-tB.x * back + (b1.x * r1 + b2.x * r2) * sp) * m;
      pPos[n * 3 + 1] = tA.y - tB.y * nz + (-tB.y * back + (b1.y * r1 + b2.y * r2) * sp) * m;
      pPos[n * 3 + 2] = tA.z - tB.z * nz + (-tB.z * back + (b1.z * r1 + b2.z * r2) * sp) * m;
      pAge[n] = age / life; pSeed[n] = hash(j * 5 + 5);
      n++;
    }
    pGeo.setDrawRange(0, n);
    pGeo.attributes.position.needsUpdate = true; pGeo.attributes.aAge.needsUpdate = true; pGeo.attributes.aSeed.needsUpdate = true;
  }

  // ---------- loop, scroll, pointer ----------
  let T = reduce ? (sS + 0.1) / SPEED : 0, last = null, running = false;
  const draw = () => renderer.render(scene, camera);
  function frame(now) {
    if (!running) return;
    const dt = last === null ? 1 / 60 : Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    T += dt;
    update(T, dt);
    draw();
    requestAnimationFrame(frame);
  }
  const shouldRun = () => !reduce && !document.hidden && scrollP < 0.999;
  function syncRun() {
    if (shouldRun() && !running) { running = true; last = null; requestAnimationFrame(frame); }
    else if (!shouldRun()) running = false;
  }
  function onScroll() {
    const h = hero.offsetHeight || 1;
    scrollP = Math.min(1, Math.max(0, window.scrollY / h));
    if (reduce) scrollP = 0;
    syncRun();
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  document.addEventListener('visibilitychange', syncRun);
  window.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    mx = (e.clientX / window.innerWidth) * 2 - 1;
    my = -((e.clientY / window.innerHeight) * 2 - 1);
  }, { passive: true });
  const ro = new ResizeObserver(() => { layout(); if (!running) { update(T, 0); draw(); } });
  ro.observe(canvas);
  layout();
  onScroll();
  update(T, 1 / 60);
  draw();
  hero.classList.add('webgl');
}

function radialTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.18, 'rgba(255,230,200,0.85)');
  gr.addColorStop(0.45, 'rgba(255,150,80,0.25)'); gr.addColorStop(1, 'rgba(255,120,60,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Ship model: nose along +Y, about one unit long, dorsal side +Z.
function makeShip(envTex) {
  const g = new THREE.Group();
  const white = new THREE.MeshPhysicalMaterial({ color: 0xf2f4f8, metalness: 0.3, roughness: 0.26, clearcoat: 1, clearcoatRoughness: 0.12, envMap: envTex, envMapIntensity: 0.85 });
  const dark = new THREE.MeshPhysicalMaterial({ color: 0x1c2029, metalness: 0.75, roughness: 0.3, clearcoat: 0.6, clearcoatRoughness: 0.2, envMap: envTex, envMapIntensity: 0.9 });
  const accent = new THREE.MeshStandardMaterial({ color: 0xe5482d, metalness: 0.25, roughness: 0.42, envMap: envTex, envMapIntensity: 0.6 });
  const R = 0.1, prof = [new THREE.Vector2(0, -0.46), new THREE.Vector2(0.078, -0.46), new THREE.Vector2(0.094, -0.445)];
  for (let i = 0; i <= 20; i++) { const t = i / 20; prof.push(new THREE.Vector2(R * (0.94 + 0.06 * Math.sin(t * Math.PI * 0.5)), -0.43 + t * 0.57)); }
  for (let i = 1; i <= 44; i++) { const t = i / 44; prof.push(new THREE.Vector2(R * Math.pow(1 - Math.pow(t, 2.1), 0.6), 0.14 + t * 0.42)); }
  g.add(new THREE.Mesh(new THREE.LatheGeometry(prof, 72), white));
  const band = new THREE.Mesh(new THREE.CylinderGeometry(R * 1.004, R * 1.004, 0.05, 72, 1, true), accent);
  band.position.y = -0.02;
  g.add(band);
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x0b1a3d, metalness: 0.2, roughness: 0.08, clearcoat: 1, envMap: envTex, envMapIntensity: 1.2, emissive: 0x1d4bff, emissiveIntensity: 0.25 });
  for (const a of [-0.55, 0, 0.55]) {
    const w = new THREE.Mesh(new THREE.CircleGeometry(0.019, 24), glass);
    const r = R * 1.006;
    w.position.set(Math.sin(a) * r, 0.085, Math.cos(a) * r);
    w.lookAt(Math.sin(a) * 2, 0.085, Math.cos(a) * 2);
    g.add(w);
  }
  const fs = new THREE.Shape();
  fs.moveTo(0, -0.43); fs.lineTo(0.17, -0.53); fs.lineTo(0.17, -0.41); fs.quadraticCurveTo(0.07, -0.3, 0, -0.15); fs.closePath();
  const fg = new THREE.ExtrudeGeometry(fs, { depth: 0.012, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 2, curveSegments: 12 });
  fg.translate(R * 0.88, 0, -0.006);
  for (let k = 0; k < 4; k++) {
    const f = new THREE.Mesh(fg, dark);
    f.rotation.y = k * Math.PI / 2 + Math.PI / 4;
    g.add(f);
  }
  const bell = new THREE.Mesh(new THREE.LatheGeometry([
    new THREE.Vector2(0.05, -0.455), new THREE.Vector2(0.055, -0.48), new THREE.Vector2(0.068, -0.52), new THREE.Vector2(0.082, -0.555),
  ], 48), new THREE.MeshPhysicalMaterial({ color: 0x3a404d, metalness: 0.9, roughness: 0.34, envMap: envTex, side: THREE.DoubleSide }));
  g.add(bell);
  const hot = new THREE.Mesh(new THREE.CircleGeometry(0.05, 32), new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.74, 0.46).multiplyScalar(3), toneMapped: false }));
  hot.rotation.x = Math.PI / 2;
  hot.position.y = -0.47;
  g.add(hot);
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.32, 24, 1, true), new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.62, 0.32).multiplyScalar(1.6), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
  flame.geometry.translate(0, -0.16, 0);
  flame.rotation.x = Math.PI;
  flame.position.y = -0.48;
  const flameHolder = new THREE.Group();
  flameHolder.add(flame);
  g.add(flameHolder);
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTexture(), color: 0xffb070, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false }));
  glow.position.y = -0.56;
  g.add(glow);
  g.userData = { glow, flame: flameHolder };
  return g;
}

// 3D simplex noise: Ian McEwan and Stefan Gustavson, "webgl-noise" (MIT).
const NOISE_GLSL = `
vec3 mod289(vec3 x){ return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x){ return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x){ return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r){ return 1.79284291400159 - 0.85373472095314 * r; }
float snoise(vec3 v){
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(i.z + vec4(0.0, i1.z, i2.z, 1.0)) + i.y + vec4(0.0, i1.y, i2.y, 1.0)) + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}
float fbm(vec3 p, int oct){
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 8; i++) { if (i >= oct) break; s += a * snoise(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= 0.5; }
  return s;
}
vec3 hash33(vec3 p){
  p = fract(p * vec3(443.897, 441.423, 437.195));
  p += dot(p, p.yxz + 19.19);
  return fract((p.xxy + p.yxx) * p.zyx);
}
float craters(vec3 p, float scale, float seed, float density){
  vec3 q = p * scale, ip = floor(q), fp = fract(q);
  float h = 0.0;
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 o = vec3(float(x), float(y), float(z));
    vec3 r = hash33(ip + o + seed);
    vec3 r2 = hash33(ip + o + seed + 17.31);
    if (r2.y > density) continue;
    vec3 c = o + 0.15 + r * 0.7;
    float rad = 0.16 + 0.3 * r2.x;
    float d = length(fp - c) / rad;
    float bowl = d < 1.0 ? (d * d - 1.0) : 0.0;
    float rim = exp(-pow((d - 1.0) * 3.6, 2.0)) * 0.42;
    float ej = d > 1.0 ? exp(-(d - 1.0) * 2.5) * 0.06 : 0.0;
    h += bowl * 0.7 + rim + ej;
  }
  return h;
}
`;

const MARS_GLSL = `
uniform int uMode;
varying vec2 vUv;
void main(){
  float lon = (vUv.x - 0.5) * 6.28318530718;
  float lat = (vUv.y - 0.5) * 3.14159265359;
  vec3 p = vec3(cos(lat) * sin(lon), sin(lat), cos(lat) * cos(lon));
  float big = fbm(p * 1.25 + vec3(4.1, 1.3, 7.7), 6);
  float mid = fbm(p * 3.6 + vec3(11.0, 3.0, 5.0), 5);
  float cr1 = craters(p, 5.0, 1.0, 0.38);
  float cr2 = craters(p, 11.0, 7.0, 0.32);
  float cr3 = craters(p, 23.0, 13.0, 0.28);
  vec3 vc = normalize(vec3(-0.55, 0.32, -0.77));
  float vang = acos(clamp(dot(p, vc), -1.0, 1.0));
  float volcano = exp(-pow(vang / 0.11, 2.0)) - 0.55 * exp(-pow(vang / 0.02, 2.0));
  float ca = lat - (-0.16 + 0.035 * sin(lon * 5.0) + 0.02 * mid);
  float canyon = exp(-pow(ca / 0.03, 2.0)) * smoothstep(-1.95, -1.55, lon) * (1.0 - smoothstep(-0.75, -0.45, lon));
  if (uMode == 1) {
    float h = 0.5 * big + 0.22 * mid + 0.07 * fbm(p * 14.0, 3)
            + 0.16 * cr1 + 0.09 * cr2 + 0.05 * cr3 + 0.55 * volcano - 0.45 * canyon;
    gl_FragColor = vec4(vec3(clamp(h * 0.45 + 0.5, 0.0, 1.0)), 1.0);
    return;
  }
  vec3 q = p + 0.35 * vec3(fbm(p * 1.6 + 2.0, 3), fbm(p * 1.6 + 7.0, 3), fbm(p * 1.6 + 13.0, 3));
  float alb = fbm(q * 0.95 + vec3(5.3, 2.2, 8.1), 6) + 0.16 * mid;
  float dark = smoothstep(-0.02, 0.5, alb) * (1.0 - 0.55 * smoothstep(0.9, 1.25, abs(lat)));
  vec3 dust = vec3(0.80, 0.53, 0.36), ochre = vec3(0.70, 0.40, 0.24), basalt = vec3(0.36, 0.25, 0.19);
  vec3 col = mix(ochre, dust, smoothstep(-0.35, 0.45, mid + 0.5 * big));
  col = mix(col, basalt, dark * 0.78);
  vec3 hc = normalize(vec3(0.62, -0.55, 0.56));
  float hellas = exp(-pow(acos(clamp(dot(p, hc), -1.0, 1.0)) / 0.3, 2.0));
  col = mix(col, vec3(0.86, 0.64, 0.47), hellas * 0.55);
  col *= 1.0 + 0.1 * clamp(cr1 + 0.6 * cr2 + 0.4 * cr3, -1.0, 1.0);
  col *= 0.93 + 0.14 * (fbm(p * 22.0, 3) * 0.5 + 0.5);
  col = mix(col, vec3(0.42, 0.28, 0.21), clamp(volcano, 0.0, 1.0) * 0.5);
  col *= 1.0 - 0.32 * canyon;
  float edge = 0.07 * fbm(p * 7.0 + 3.0, 3);
  float cap = smoothstep(1.16, 1.25, lat + edge) + smoothstep(1.27, 1.35, -lat + edge);
  col = mix(col, vec3(0.95, 0.94, 0.92), clamp(cap, 0.0, 1.0));
  gl_FragColor = vec4(pow(col, vec3(2.2)), 1.0);
}
`;

// start once every constant above has been defined
if (renderer) init();
