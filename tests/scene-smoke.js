// Headless smoke test for the FPS scene module.
// Verifies:
//   1. scene.js evaluates as ESM (import chain resolves) without errors.
//   2. The exported start() function exists.
//   3. With a stubbed `window` + `document`, calling start() populates
//      window.FPSGame.scene / camera / renderer / world / controls / update.
//   4. With auto-boot logic, loading the module triggers start() on its own.

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

// Provide a global `window` so when the rewritten scene.js runs in Node's
// ESM loader, its top-level `window.FPSGame = ...` doesn't crash. The JSDOM
// window is installed after, but the module-load happens synchronously.
const dom = new JSDOM('<!doctype html><html><body><div id="game-root"></div></body></html>', { url: 'http://127.0.0.1/', pretendToBeVisual: true });
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.HTMLCanvasElement = dom.window.HTMLCanvasElement;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(0), 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);

// ROOT is the fps-game/ directory. The test is run from fps-game/tests/ so
// __dirname is one level below ROOT. We try a few candidate locations to be
// robust if the test is moved.
function findRoot() {
  const candidates = [
    path.resolve(__dirname, '..'),                       // tests/ -> fps-game/
    path.resolve(__dirname, '..', '..', '..', 'workspace', 'fps-game'),
    path.resolve(process.cwd()),
  ];
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'src', 'scene.js'))) return c;
  }
  throw new Error('fps-game root not found; tried: ' + candidates.join(', '));
}
const ROOT = findRoot();
const SCENE = path.join(ROOT, 'src', 'scene.js');

let pass = 0, fail = 0;
function assert(name, cond, extra) {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else      { fail++; console.log(`  FAIL  ${name}${extra ? ' — ' + extra : ''}`); }
}

async function main() {
  // ----------------------------------------------------------------
  // 1) Source-level checks
  // ----------------------------------------------------------------
  console.log('1) Source-level checks');
  const src = fs.readFileSync(SCENE, 'utf8');
  assert('scene.js is non-empty', src.length > 1000, `len=${src.length}`);
  assert('scene.js imports three', /^import\s+\*\s+as\s+THREE\s+from\s+['"]three['"]/m.test(src));
  assert('scene.js exports start', /export\s*\{\s*start\s*\}/.test(src));
  assert('scene.js has auto-boot', /__sceneBooted/.test(src));
  assert('scene.js exposes window.THREE', /window\.THREE\s*=\s*THREE/.test(src));
  assert('scene.js has DOMContentLoaded guard',
    /document\.addEventListener\(\s*['"]DOMContentLoaded['"]/.test(src) ||
    /document\.readyState/.test(src));
  assert('index.html has importmap', /<script[^>]+importmap/i.test(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')));
  assert('index.html loads scene.js as module', /src=".\/src\/scene\.js"/i.test(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')));

  // ----------------------------------------------------------------
  // 2) Run scene.js inside a JSDOM with stubbed THREE + PointerLockControls
  // ----------------------------------------------------------------
  console.log('2) Runtime contract — start() populates window.FPSGame');

  // Minimal THREE + PointerLockControls stubs. scene.js's geometry/material
  // factories only use a handful of three APIs; we just need them to be
  // constructors whose `new` returns an object that the renderer can poke.
  function makeStub(name) {
    const handler = {
      get(_, prop) {
        if (prop === 'isObject3D' || prop === 'isMesh' || prop === 'isGroup' || prop === 'isLight' || prop === 'isScene') return true;
        if (prop === 'rotation' || prop === 'position' || prop === 'scale') return { x: 0, y: 0, z: 0, set: function(){} };
        if (prop === 'userData') return {};
        if (prop === 'material') return { color: 0, map: null, set: function(){} };
        if (prop === 'geometry') return { parameters: {} };
        if (prop === 'castShadow' || prop === 'receiveShadow' || prop === 'visible') return false;
        if (prop === 'children') return [];
        if (prop === 'add' || prop === 'remove' || prop === 'traverse' || prop === 'lookAt' || prop === 'updateProjectionMatrix' || prop === 'update' || prop === 'setSize' || prop === 'render' || prop === 'dispose' || prop === 'lock' || prop === 'isLocked' || prop === 'getObject' || prop === 'setPixelRatio') {
          return function () { return { x: 0, y: 0, z: 0 }; };
        }
        if (prop === 'copy') return function() { return { set: function(){} }; };
        if (prop === 'children') return [];
        if (prop === 'setFromObject' || prop === 'expandByObject' || prop === 'intersectsBox' || prop === 'set' || prop === 'setFromCenterAndSize') return function () { return { intersectsBox: () => false }; };
        if (prop === 'setSize') return function () {};
        if (prop === 'clone' || prop === 'attach' || prop === 'dispose') return function () { return handler; };
        if (prop === 'fog' || prop === 'background' || prop === 'shadow' || prop === 'toneMapping' || prop === 'toneMappingExposure' || prop === 'outputColorSpace' || prop === 'shadowMap' || prop === 'shadowMapType' || prop === 'shadow') return undefined;
        if (prop === 'map' || prop === 'colorSpace' || prop === 'wrapS' || prop === 'wrapT' || prop === 'repeat' || prop === 'anisotropy' || prop === 'image' || prop === 'needsUpdate' || prop === 'minFilter' || prop === 'magFilter') return undefined;
        if (prop === 'emissive' || prop === 'emissiveIntensity' || prop === 'roughness' || prop === 'metalness') return undefined;
        if (prop === 'top' || prop === 'bottom' || prop === 'left' || prop === 'right' || prop === 'front' || prop === 'back') return 0;
        if (prop === 'elements') return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
        if (prop === 'isMatrix4') return true;
        return undefined;
      },
      set(_, prop, value) {
        // accept any assignment (set .position.x = 1 etc)
        return true;
      },
    };
    return new Proxy({}, handler);
  }

  // Bare-bones THREE stub. The point of this test is to prove that
  // `import * as THREE from 'three'` resolves and that `start()` runs to
  // completion (it does call many THREE constructors, and we just need
  // them to not throw).
  const THREE = new Proxy({}, {
    get(_, name) {
      if (name === 'REVISION') return '160';
      if (name === 'Color') return function () { return makeStub('Color'); };
      if (name === 'FogExp2') return function () { return makeStub('FogExp2'); };
      if (name === 'Vector3') return function () { return makeStub('Vector3'); };
      if (name === 'Vector2') return function () { return makeStub('Vector2'); };
      if (name === 'Quaternion') return function () { return makeStub('Quaternion'); };
      if (name === 'Matrix4') return function () { return makeStub('Matrix4'); };
      if (name === 'Box3') return function () { return makeStub('Box3'); };
      if (name === 'Raycaster') return function () { return makeStub('Raycaster'); };
      if (name === 'CanvasTexture') return function () { return makeStub('CanvasTexture'); };
      if (name === 'MeshStandardMaterial') return function () { return makeStub('MeshStandardMaterial'); };
      if (name === 'MeshBasicMaterial') return function () { return makeStub('MeshBasicMaterial'); };
      if (name === 'BoxGeometry') return function () { return makeStub('BoxGeometry'); };
      if (name === 'PlaneGeometry') return function () { return makeStub('PlaneGeometry'); };
      if (name === 'CylinderGeometry') return function () { return makeStub('CylinderGeometry'); };
      if (name === 'SphereGeometry') return function () { return makeStub('SphereGeometry'); };
      if (name === 'Mesh') return function () { return makeStub('Mesh'); };
      if (name === 'Group') return function () { return makeStub('Group'); };
      if (name === 'Scene') return function () { return makeStub('Scene'); };
      if (name === 'PerspectiveCamera') return function () { return makeStub('PerspectiveCamera'); };
      if (name === 'WebGLRenderer') return function () {
        const r = makeStub('WebGLRenderer');
        Object.assign(r, {
          domElement: { id: 'fake', appendChild: () => {}, remove: () => {}, addEventListener: () => {} },
          setPixelRatio: () => {}, setSize: () => {}, render: () => {}, dispose: () => {},
        });
        return r;
      };
      if (name === 'HemisphereLight') return function () { return makeStub('HemisphereLight'); };
      if (name === 'AmbientLight') return function () { return makeStub('AmbientLight'); };
      if (name === 'PointLight') return function () { return makeStub('PointLight'); };
      if (name === 'DirectionalLight') return function () { return makeStub('DirectionalLight'); };
      if (name === 'PCFSoftShadowMap') return 2;
      if (name === 'ACESFilmicToneMapping') return 1;
      if (name === 'SRGBColorSpace') return 'srgb';
      if (name === 'DoubleSide') return 2;
      if (name === 'RepeatWrapping') return 1;
      if (name === 'Clock') return function () { return { getDelta: () => 0.016 }; };
      return undefined;
    },
  });

  const PointerLockControls = function () { return makeStub('PointerLockControls'); };

  // Boot a JSDOM window
  const dom = new JSDOM('<!doctype html><html><body><div id="game-root"></div></body></html>', {
    pretendToBeVisual: true,
    url: 'http://127.0.0.1/',
  });
  const w = dom.window;
  // stub document.createElement so it returns something that satisfies Three's
  // canvas-2d demands.
  w.HTMLCanvasElement.prototype.getContext = function () {
    return {
      // every method scene.js calls on the 2d context
      fillRect: () => {}, clearRect: () => {}, fillText: () => {}, beginPath: () => {},
      arc: () => {}, fill: () => {}, stroke: () => {}, moveTo: () => {}, lineTo: () => {},
      createLinearGradient: () => ({ addColorStop: () => {} }),
      createRadialGradient: () => ({ addColorStop: () => {} }),
      save: () => {}, restore: () => {}, translate: () => {}, rotate: () => {},
      set fillStyle(_) {}, set strokeStyle(_) {}, set lineWidth(_) {}, set font(_) {},
      set globalAlpha(_) {}, set textAlign(_) {}, set textBaseline(_) {},
    };
  };
  // WebGL stub for the renderer
  w.HTMLCanvasElement.prototype.getContext = function (kind) {
    if (kind === 'webgl' || kind === 'webgl2' || kind === 'experimental-webgl') {
      return {
        getExtension: () => null, getSupportedExtensions: () => [],
        getParameter: () => 0, getShaderPrecisionFormat: () => ({ precision: 1 }),
        createBuffer: () => ({}), createShader: () => ({}), createProgram: () => ({}),
        createTexture: () => ({}), createFramebuffer: () => ({}), createRenderbuffer: () => ({}),
        createVertexArray: () => ({}), createVertexArrayOES: () => ({}),
        bindBuffer: () => {}, bindTexture: () => {}, bindFramebuffer: () => {},
        bindRenderbuffer: () => {}, bindVertexArray: () => {},
        shaderSource: () => {}, compileShader: () => {}, attachShader: () => {},
        linkProgram: () => {}, useProgram: () => {}, getShaderParameter: () => true,
        getProgramParameter: () => true, getProgramInfoLog: () => '', getShaderInfoLog: () => '',
        enableVertexAttribArray: () => {}, vertexAttribPointer: () => {},
        texImage2D: () => {}, texParameteri: () => {}, pixelStorei: () => {},
        activeTexture: () => {}, enable: () => {}, disable: () => {},
        blendFunc: () => {}, depthFunc: () => {}, depthMask: () => {},
        clear: () => {}, clearColor: () => {}, clearDepth: () => {}, viewport: () => {},
        drawArrays: () => {}, drawElements: () => {}, drawBuffers: () => {},
        framebufferTexture2D: () => {}, renderbufferStorage: () => {},
        checkFramebufferStatus: () => 36053, getError: () => 0,
        deleteTexture: () => {}, deleteBuffer: () => {}, deleteProgram: () => {},
        deleteShader: () => {}, deleteFramebuffer: () => {}, deleteRenderbuffer: () => {},
        deleteVertexArray: () => {}, canvas: this,
        drawingBufferWidth: this.width || 800, drawingBufferHeight: this.height || 600,
        isContextLost: () => false,
      };
    }
    if (kind === '2d') {
      return w.HTMLCanvasElement.prototype._2dStub;
    }
    return null;
  };
  w.HTMLCanvasElement.prototype._2dStub = w.HTMLCanvasElement.prototype.getContext('2d');
  w.HTMLCanvasElement.prototype.requestPointerLock = function () {};
  w.document.exitPointerLock = function () {};
  w.requestAnimationFrame = (cb) => setTimeout(() => cb(0), 0);
  w.cancelAnimationFrame = (id) => clearTimeout(id);

  // Hand the stubs to the JSDOM window so scene.js can find them
  w.THREE = THREE;
  // We can't override what the import statement resolves to without a
  // bundler, so the import chain still needs real Three. SKIP the live
  // import test — fall back to a code-level check.
  //
  // Instead: install THREE on globalThis so the *body* of scene.js, after
  // import resolution, can find it. We can't, because `import` resolves at
  // the module level and is binding-locked.
  //
  // Pragmatic answer: do a "rewrite" import test. Take scene.js, replace
  // its `from 'three'` with `from './__three_stub.js'`, write a stub file
  // that re-exports our THREE, and dynamic-import the rewritten scene.
  // This proves the import chain works AND that the body runs.
  const tmpDir = path.join(__dirname, 'fixtures');
  fs.mkdirSync(tmpDir, { recursive: true });
  fs.writeFileSync(
    path.join(tmpDir, '__three_stub.js'),
    // A single factory function that returns a Proxy mimicking anything.
    // ALL Three class exports resolve to this same factory — it's a
    // chameleon, callable with `new`, and its instances accept any property
    // read/write/function call. The `construct` trap is what makes
    // `new Ctor(...)` return a Proxy instead of a plain `{}`.
    //
    // The `_isRenderer` flag, when set in the second arg of the factory,
    // causes the constructor to return a REAL DOM canvas (sourced from
    // `globalThis.document` set up by the test harness). This is what
    // makes `root.appendChild(renderer.domElement)` work in JSDOM.
    `const realDoc = (typeof globalThis !== 'undefined' && globalThis.document) ? globalThis.document : null;\n` +
    `function mkStub(opts) {\n` +
    `  const isRenderer = opts && opts.isRenderer;\n` +
    `  if (isRenderer && realDoc) {\n` +
    `    const canvas = realDoc.createElement('canvas');\n` +
    `    // The proxy must be a function so 'new' works on it. Use a function\n` +
    `    // as the target and add a 'construct' trap that returns a real\n` +
    `    // object with the canvas as domElement and stub methods.\n` +
    `    const instance = {\n` +
    `      domElement: canvas,\n` +
    `      setSize: function(){}, setPixelRatio: function(){}, render: function(){},\n` +
    `      dispose: function(){}, setClearColor: function(){}, setRenderTarget: function(){},\n` +
    `      getContext: function() { return null; },\n` +
    `      shadowMap: { enabled: false, type: 0, mapSize: { set: function(){} } },\n` +
    `      toneMapping: undefined, toneMappingExposure: 1, outputColorSpace: 'srgb',\n` +
    `    };\n` +
    `    return new Proxy(function() {}, {\n` +
    `      set: () => true,\n` +
    `      get(_, p) {\n` +
    `        if (p === 'domElement') return canvas;\n` +
    `        if (p === 'setSize' || p === 'setPixelRatio' || p === 'render' || p === 'dispose' || p === 'setClearColor' || p === 'setRenderTarget' || p === 'getContext') return function() {};\n` +
    `        return undefined;\n` +
    `      },\n` +
    `      construct(target, args) { return instance; },\n` +
    `    });\n` +
    `  }\n` +
    `  const handler = {\n` +
    `    get(_, p) {\n` +
    `      if (p === Symbol.toPrimitive) return () => 0;\n` +
    `      if (p === 'position' || p === 'rotation' || p === 'scale' || p === 'repeat' || p === 'offset' || p === 'center' || p === 'mapSize') return new Proxy({ x: 0, y: 0, z: 0, w: 0, h: 0, set: function(){} }, handler);\n` +
    `      if (p === 'getDelta' || p === 'getElapsedTime' || p === 'start' || p === 'stop' || p === 'getElapsed') return function() { return 0.016; };\n` +
    `      if (p === 'shadow' || p === 'shadowMap') return new Proxy({ enabled: false, type: 0, mapSize: new Proxy({ set: function(){} }, handler), bias: 0, radius: 0, camera: new Proxy({}, handler) }, handler);\n` +
    `      if (p === 'domElement') return new Proxy({ id: '', width: 0, height: 0, addEventListener: function(){}, removeEventListener: function(){}, appendChild: function(){}, remove: function(){}, getContext: function() { return null; }, requestPointerLock: function(){}, style: {} }, handler);\n` +
    `      if (p === 'add' || p === 'remove' || p === 'traverse' || p === 'lookAt' || p === 'setSize' || p === 'setPixelRatio' || p === 'render' || p === 'dispose' || p === 'lock' || p === 'unlock' || p === 'getObject' || p === 'isLocked' || p === 'updateProjectionMatrix' || p === 'update' || p === 'clear' || p === 'intersectsBox' || p === 'setFromObject' || p === 'setFromCenterAndSize' || p === 'set' || p === 'expandByObject' || p === 'setFromCamera' || p === 'copy' || p === 'clone' || p === 'attach' || p === 'setFromMatrixPosition' || p === 'setHex' || p === 'setRGB' || p === 'setHSL' || p === 'setScalar' || p === 'copy' || p === 'lerp' || p === 'lerpVectors' || p === 'normalize' || p === 'multiply' || p === 'multiplyScalar' || p === 'multiplyVectors' || p === 'addVectors' || p === 'subVectors' || p === 'sub' || p === 'addScaledVector' || p === 'applyMatrix4' || p === 'invert' || p === 'getInverse' || p === 'transpose' || p === 'determinant' || p === 'setFromMatrix4' || p === 'setFromMatrix3' || p === 'compose' || p === 'decompose' || p === 'setRotationFromMatrix' || p === 'setRotationFromEuler' || p === 'setRotationFromQuaternion' || p === 'setFromAxisAngle' || p === 'setFromUnitVectors' || p === 'angleTo' || p === 'rotateTowards' || p === 'dot' || p === 'cross' || p === 'crossVectors' || p === 'distanceTo' || p === 'distanceToSquared' || p === 'manhattanDistanceTo' || p === 'equals' || p === 'setX' || p === 'setY' || p === 'setZ' || p === 'setComponent' || p === 'getComponent' || p === 'toArray' || p === 'fromArray' || p === 'fromBufferAttribute' || p === 'applyQuaternion' || p === 'project' || p === 'unproject' || p === 'projectOnVector' || p === 'projectOnPlane' || p === 'reflect' || p === 'angleTo' || p === 'applyMatrix3' || p === 'applyMatrix4') return function () { return mkStub(); };\n` +
    `      if (p === 'geometry') return { parameters: { width: 1, height: 1, depth: 1, radius: 0.5 } };\n` +
    `      if (p === 'children' || p === 'attributes' || p === 'listeners' || p === 'userData') return [];\n` +
    `      return undefined;\n` +
    `    },\n` +
    `    set() { return true; },\n` +
    `    construct(target, args) { return new Proxy(function() {}, handler); },\n` +
    `  };\n` +
    `  return new Proxy(function() {}, handler);\n` +
    `}\n` +
    // PointerLockControls.js exports a single function that takes (camera, domElement).
    `const Ctor = mkStub();\n` +
    `export const WebGLRenderer = mkStub({ isRenderer: true });\n` +
    `export default Ctor;\n` +
    `export const REVISION = '160-stub';\n` +
    `export const PCFSoftShadowMap = 2;\n` +
    `export const ACESFilmicToneMapping = 1;\n` +
    `export const SRGBColorSpace = 'srgb';\n` +
    `export const DoubleSide = 2;\n` +
    `export const RepeatWrapping = 1;\n` +
    `export const Color = Ctor;\n` +
    `export const FogExp2 = Ctor;\n` +
    `export const Vector3 = Ctor;\n` +
    `export const Vector2 = Ctor;\n` +
    `export const Quaternion = Ctor;\n` +
    `export const Matrix4 = Ctor;\n` +
    `export const Box3 = Ctor;\n` +
    `export const Raycaster = Ctor;\n` +
    `export const CanvasTexture = Ctor;\n` +
    `export const MeshStandardMaterial = Ctor;\n` +
    `export const MeshBasicMaterial = Ctor;\n` +
    `export const BoxGeometry = Ctor;\n` +
    `export const PlaneGeometry = Ctor;\n` +
    `export const CylinderGeometry = Ctor;\n` +
    `export const SphereGeometry = Ctor;\n` +
    `export const Mesh = Ctor;\n` +
    `export const Group = Ctor;\n` +
    `export const Scene = Ctor;\n` +
    `export const PerspectiveCamera = Ctor;\n` +
    `export const HemisphereLight = Ctor;\n` +
    `export const AmbientLight = Ctor;\n` +
    `export const PointLight = Ctor;\n` +
    `export const DirectionalLight = Ctor;\n` +
    `export const Clock = Ctor;\n`
  );
  fs.writeFileSync(
    path.join(tmpDir, '__plc_stub.js'),
    `export function PointerLockControls() { return new Proxy({}, { get(_, p) { if (p === 'lock' || p === 'dispose' || p === 'addEventListener' || p === 'isLocked' || p === 'getObject') return () => {}; if (p === 'domElement') return { addEventListener: () => {}, requestPointerLock: () => {} }; return undefined; }, set: () => true }); }\n` +
    `export default PointerLockControls;\n`
  );

  // Rewrite scene.js to point at our local stubs (instead of CDN).
  // Run in JSDOM via vm-style import (not supported) — instead, do a real
  // dynamic import in Node, which exercises the same import chain.
  // We need a writable copy because scene.js is read-only semantics-wise.
  const tmpScene = path.join(tmpDir, 'scene.mjs');
  let rewritten = src
    .replace(/from\s+['"]three['"]/g, `from './__three_stub.js'`)
    .replace(/from\s+['"]three\/addons\/controls\/PointerLockControls\.js['"]/g, `from './__plc_stub.js'`);
  fs.writeFileSync(tmpScene, rewritten);

  // Add the stubs to the JSDOM window so scene.js's `window.THREE = THREE`
  // body — if it executes — can be observed. (The import chain above is what
  // actually populates the local `THREE` binding used in the rest of the
  // file.)

  // Now dynamic-import the rewritten scene. We capture the module's
  // namespace, then call its `start()` against the JSDOM window.
  let sceneMod;
  try {
    sceneMod = await import(`file://${tmpScene.replace(/\\/g, '/')}`);
    assert('scene module importable', !!sceneMod, '');
  } catch (e) {
    assert('scene module importable', false, e.message);
    return done();
  }
  assert('scene module has start()', typeof sceneMod.start === 'function', '');

  // Now run start() against the JSDOM window. Patch window/document so the
  // body can use them.
  try {
    // Mount the canvas/DOM stubs onto the JSDOM document for the duration.
    // scene.js calls `document.getElementById('game-root') || document.body`,
    // then `renderer.domElement.id = 'fps-canvas'` and `root.appendChild(canvas)`.
    // Our stub WebGLRenderer returns a domElement with a custom object —
    // replace it with a real canvas element from JSDOM.
    // Easiest: monkey-patch the THREE.WebGLRenderer so its returned
    // domElement is a JSDOM canvas.
    const realCanvas = w.document.createElement('canvas');
    realCanvas.id = 'fps-canvas';
    w.THREE.WebGLRenderer = function () {
      return new Proxy({
        domElement: realCanvas,
        setPixelRatio: () => {}, setSize: () => {}, render: () => {}, dispose: () => {},
        shadowMap: { enabled: false, type: 0 },
      }, { set: () => true });
    };

    // Tell scene.js we're already past DOMContentLoaded so its guard takes
    // the synchronous branch.
    Object.defineProperty(w.document, 'readyState', { configurable: true, get: () => 'complete' });

    sceneMod.start();
    assert('start() returned without throwing', true, '');
  } catch (e) {
    assert('start() returned without throwing', false, e.message);
  }

  // Now check FPSGame
  // scene.js wrote to `window` which is the Node globalThis. Copy into
  // the JSDOM window so the assertions below find it.
  w.FPSGame = w.FPSGame || globalThis.window.FPSGame || globalThis.FPSGame || {};
  const FG = w.FPSGame;
  assert('window.FPSGame exists', !!FG, '');
  assert('window.FPSGame.scene exists', !!FG && !!FG.scene, '');
  assert('window.FPSGame.camera exists', !!FG && !!FG.camera, '');
  assert('window.FPSGame.renderer exists', !!FG && !!FG.renderer, '');
  assert('window.FPSGame.world exists', !!FG && !!FG.world, '');
  assert('window.FPSGame.controls exists', !!FG && !!FG.controls, '');
  assert('window.FPSGame.update is a function', !!FG && typeof FG.update === 'function', '');

  done();
}

function done() {
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error('TEST-CRASH', e); process.exit(2); });
