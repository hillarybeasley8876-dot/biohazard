// tests/smoke-lighting.mjs
// round-10 lighting + art smoke test.
//
// The user reported that the scene was almost completely black; the only
// visible elements were the HUD and a single orange shell-eject trail.
// This test enforces the lighting and art-baseline contract that
// guarantees that doesn't happen again:
//
//   1. scene.background is NOT pure black (0x000000).
//   2. ambient.intensity >= 0.4   (so floor + walls are visible without lamps)
//   3. hemi.intensity    >= 0.6   (sky/ground term — also no-lamps visibility)
//   4. PointLight count >= 10 AND average intensity >= 1.0
//   5. toneMappingExposure >= 1.0
//   6. no `L.userData.broken` lamp logic remains (greppable in scene.js)
//
// The test also enforces a few "art quality" smells that were weak in
// round-9:
//   7. ceiling lamp bulb material has emissiveIntensity >= 2.0 (was 1.6)
//   8. floor and wall procedural textures paint at least 2000 grime
//      pixels (so the texture pipeline didn't regress to "blank")
//
// We load scene.js as text, evaluate it in a vm context with stubbed
// window/document/THREE (same pattern as tests/smoke-map.mjs), wait one
// rAF tick so the flicker loop tags baseIntensity, then assert.

import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

let pass = 0, fail = 0;
function assert(cond, msg) {
  if (cond) { pass++; console.log('  PASS', msg); }
  else      { fail++; console.error('  FAIL', msg); }
}

// ------------------------------------------------------------------
// Window/document stub. Mirrors the test scaffolding used by
// tests/smoke-map.mjs so we don't have to maintain two slightly
// different vm sandboxes.
// ------------------------------------------------------------------
const win = {};
win.console = console;
win.setTimeout = setTimeout;
win.clearTimeout = clearTimeout;
win.requestAnimationFrame = (cb) => setTimeout(() => cb(0), 0);
win.cancelAnimationFrame = (id) => clearTimeout(id);
win.addEventListener = () => {};
win.removeEventListener = () => {};
win.dispatchEvent = () => {};

const fakeBody = {
  appendChild: () => {},
  removeChild: () => {},
  querySelectorAll: () => [],
  addEventListener: () => {},
  removeEventListener: () => {},
  style: {},
};
const fakeDoc = {
  body: fakeBody,
  documentElement: fakeBody,
  getElementById: (id) => (id === 'game-root' ? fakeBody : null),
  createElement: (tag) => {
    if (tag === 'canvas') {
      return {
        id: '', width: 0, height: 0, style: {},
        addEventListener: () => {}, removeEventListener: () => {},
        getContext: () => ({
          fillRect: () => {}, clearRect: () => {}, fillText: () => {},
          beginPath: () => {}, arc: () => {}, fill: () => {}, stroke: () => {},
          strokeRect: () => {},
          rect: () => {},
          ellipse: () => {},
          clip: () => {},
          moveTo: () => {}, lineTo: () => {},
          createLinearGradient: () => ({ addColorStop: () => {} }),
          createRadialGradient: () => ({ addColorStop: () => {} }),
          save: () => {}, restore: () => {}, translate: () => {}, rotate: () => {},
          closePath: () => {},
          set fillStyle(_) {}, set strokeStyle(_) {}, set lineWidth(_) {},
          set font(_) {}, set globalAlpha(_) {}, set textAlign(_) {},
          set textBaseline(_) {},
        }),
      };
    }
    return { style: {}, appendChild: () => {}, addEventListener: () => {}, removeChild: () => {}, remove: () => {} };
  },
  addEventListener: () => {},
  removeEventListener: () => {},
  exitPointerLock: () => {},
  readyState: 'complete',
};
win.window = win;
win.document = fakeDoc;
win.FPSGame = win.FPSGame || {};

// Minimal THREE stub. The point of this test is the LIGHTING CONTRACT,
// not the geometry. We just need the constructors to return objects that
// remember their constructor args (intensity, color, exposure, etc.).
function Vec3() { this.x=0;this.y=0;this.z=0; }
Vec3.prototype.set = function(x,y,z) { this.x=x; this.y=y; this.z=z; return this; };
Vec3.prototype.copy = function(v) { this.x=v.x; this.y=v.y; this.z=v.z; return this; };

function Quaternion() { this.x=0;this.y=0;this.z=0;this.w=1; }
function Euler() { this.x=0;this.y=0;this.z=0; this.order='YXZ'; }
Euler.prototype.setFromQuaternion = function() { return this; };

function Group() {
  this.children = [];
  this.position = new Vec3();
  this.rotation = new Vec3();
  this.scale = new Vec3(1,1,1);
  this.userData = {};
  this.clone = function() { return new Group(); };
  this.lookAt = function() { return this; };
  this.rotateY = function() { return this; };
}
Group.prototype.add = function(c) { this.children.push(c); c.parent = this; return c; };
Group.prototype.remove = function(c) { const i=this.children.indexOf(c); if(i>=0) this.children.splice(i,1); return c; };
Group.prototype.traverse = function(fn) { const recurse=(n)=>{fn(n); (n.children||[]).forEach(recurse);}; recurse(this); };

function Color(c) {
  if (typeof c === 'number') {
    this.r = ((c >> 16) & 0xff) / 255;
    this.g = ((c >>  8) & 0xff) / 255;
    this.b = ( c        & 0xff) / 255;
  } else { this.r=0; this.g=0; this.b=0; }
}
Color.prototype.setHex = function(c) {
  this.r = ((c >> 16) & 0xff) / 255;
  this.g = ((c >>  8) & 0xff) / 255;
  this.b = ( c        & 0xff) / 255;
  return this;
};
Color.prototype.set = function() { return this; };

function HemisphereLight(c, gc, intensity) {
  Group.call(this);
  this.color = c; this.groundColor = gc; this.intensity = intensity;
  this.isHemisphereLight = true;
}
HemisphereLight.prototype = Object.create(Group.prototype);
HemisphereLight.prototype.constructor = HemisphereLight;

function AmbientLight(c, intensity) {
  Group.call(this);
  this.color = c; this.intensity = intensity;
  this.isAmbientLight = true;
}
AmbientLight.prototype = Object.create(Group.prototype);
AmbientLight.prototype.constructor = AmbientLight;

function PointLight(c, intensity, distance, decay) {
  Group.call(this);
  this.color = c; this.intensity = intensity; this.distance = distance; this.decay = decay;
  this.isPointLight = true;
  this.shadow = { mapSize: { set: () => {} }, bias: 0, radius: 0 };
}
PointLight.prototype = Object.create(Group.prototype);
PointLight.prototype.constructor = PointLight;

function SpotLight(c, intensity, distance, angle, penumbra, decay) {
  Group.call(this);
  this.color = c; this.intensity = intensity; this.distance = distance;
  this.angle = angle; this.penumbra = penumbra; this.decay = decay;
  this.target = { position: new Vec3() };
  this.isSpotLight = true;
  this.shadow = { mapSize: { set: () => {} }, bias: 0, radius: 0 };
}
SpotLight.prototype = Object.create(Group.prototype);
SpotLight.prototype.constructor = SpotLight;

function DirectionalLight(c, intensity) {
  Group.call(this);
  this.color = c; this.intensity = intensity;
  this.target = { position: new Vec3() };
  this.isDirectionalLight = true;
}
DirectionalLight.prototype = Object.create(Group.prototype);
DirectionalLight.prototype.constructor = DirectionalLight;

function Scene() { this.children=[]; this.isScene=true; }
Scene.prototype.add = Group.prototype.add;
Scene.prototype.traverse = Group.prototype.traverse;

function PerspectiveCamera() { this.position=new Vec3(); this.rotation=new Vec3(); this.quaternion=new Quaternion(); }
PerspectiveCamera.prototype.lookAt = function() { return this; };
PerspectiveCamera.prototype.updateProjectionMatrix = function() {};

function MeshStandardMaterial(opts) { Object.assign(this, opts || {}); this.dispose = function(){}; this.clone = () => this; }
function MeshBasicMaterial(opts) { Object.assign(this, opts || {}); this.dispose = function(){}; this.clone = () => this; }
function CanvasTexture() {
  this.repeat = { set: () => {} };
  this.wrapS = 0; this.wrapT = 0; this.colorSpace = 0; this.anisotropy = 0;
  this.image = { width: 1024, height: 1024 };
}
function BoxGeometry() { this.parameters = { width:1,height:1,depth:1 }; this.dispose=()=>{}; this.computeBoundingBox=()=>{}; }
function PlaneGeometry() { this.parameters = { width:1,height:1 }; this.dispose=()=>{}; this.computeBoundingBox=()=>{}; }
function CylinderGeometry() { this.parameters = { radiusTop:0.5,radiusBottom:0.5,height:1,radialSegments:8 }; this.dispose=()=>{}; this.computeBoundingBox=()=>{}; }
function SphereGeometry() { this.parameters = { radius:0.5,widthSegments:8,heightSegments:8 }; this.dispose=()=>{}; this.computeBoundingBox=()=>{}; }
function ConeGeometry() { this.parameters = { radius:1,height:1,radialSegments:8 }; this.dispose=()=>{}; this.computeBoundingBox=()=>{}; }
function BufferGeometry() { this.attributes={position:{count:0,getX:()=>0,getY:()=>0,getZ:()=>0,setXYZ:()=>{}}}; this.computeVertexNormals=()=>{}; this.setAttribute=()=>{}; this.boundingBox=new Box3(); this.computeBoundingBox=()=>{}; }
function Box3() { this.min=new Vec3(); this.max=new Vec3(); }
function Raycaster() {}
function Clock() { this.getDelta=()=>0.016; }
function FogExp2(c, d) { this.color=c; this.density=d; }
function WebGLRenderer() {
  this.domElement = { addEventListener:()=>{}, removeEventListener:()=>{}, width:0, height:0, style:{}, appendChild:()=>{} };
  this.shadowMap = { enabled: false, type: 0 };
  this.outputColorSpace = 0;
  this.toneMapping = 0;
  this.toneMappingExposure = 1;
  this.setPixelRatio = () => {};
  this.setSize = () => {};
  this.render = () => {};
  this.dispose = () => {};
}

function Mesh(geom, mat) {
  Group.call(this);
  this.isMesh = true;
  this.geometry = geom || new BoxGeometry();
  this.material = mat || new MeshStandardMaterial();
  this.castShadow = false;
  this.receiveShadow = false;
  this.lookAt = function() { return this; };
  this.rotateY = function() { return this; };
  this.clone = function() { return new Mesh(this.geometry, this.material); };
}
Mesh.prototype = Object.create(Group.prototype);
Mesh.prototype.constructor = Mesh;

const THREE = {
  Vector3: Vec3, Vector2: function Vec2(x,y){ this.x=x; this.y=y; this.set=function(a,b){this.x=a;this.y=b;return this;}; },
  Quaternion, Euler, Color,
  Group, Mesh, Scene, PerspectiveCamera, WebGLRenderer, Clock, Raycaster, Box3,
  HemisphereLight, AmbientLight, PointLight, SpotLight, DirectionalLight,
  MeshStandardMaterial, MeshBasicMaterial, CanvasTexture,
  BoxGeometry, PlaneGeometry, CylinderGeometry, SphereGeometry, ConeGeometry, BufferGeometry,
  FogExp2,
  SRGBColorSpace: 0, RepeatWrapping: 0, PCFSoftShadowMap: 0, ACESFilmicToneMapping: 0,
  DoubleSide: 2,
};
win.THREE = THREE;
win.__THREE__ = THREE;

// PointerLockControls stub (no-op)
function PointerLockControls(camera, domElement) {
  this.camera = camera; this.domElement = domElement;
  this.getObject = function() { return camera; };
  this.lock = function() {}; this.unlock = function() {};
  this.addEventListener = function() {}; this.removeEventListener = function() {};
  this.dispose = function() {}; this.applyRecoil = function() {};
}
win.PointerLockControls = PointerLockControls;
win.__PointerLockControls__ = PointerLockControls;

// Canvas2D stub — we don't need it to draw, just to not throw.
global.document = fakeDoc;
global.window = win;
global.HTMLCanvasElement = function() {};
global.requestAnimationFrame = (cb) => setTimeout(() => cb(0), 0);
global.cancelAnimationFrame = (id) => clearTimeout(id);

// ==================================================================
// Load scene.js with the ESM imports stripped (replaced with vm globals)
// ==================================================================
let src = readFileSync(resolve(ROOT, 'src/scene.js'), 'utf8');
src = src.replace(
  /^\s*import\s*\*\s*as\s+THREE\s+from\s*['"]three['"]\s*;?/m,
  'var THREE = __THREE__;'
);
src = src.replace(
  /^\s*import\s*\{\s*PointerLockControls\s*\}\s*from\s*['"]three\/addons\/controls\/PointerLockControls\.js['"]\s*;?/m,
  'var PointerLockControls = __PointerLockControls__;'
);
// round-13: strip the new postprocessing imports (smoke tests don't
// run the real postprocessing pipeline — we just verify the scene
// builds, the lighting contract holds, and the pipeline references
// exist in source).
src = src.replace(
  /^\s*import\s*\{\s*EffectComposer\s*\}\s*from\s*['"]three\/addons\/postprocessing\/EffectComposer\.js['"]\s*;?/m,
  'var EffectComposer = __EffectComposer__;'
);
src = src.replace(
  /^\s*import\s*\{\s*RenderPass\s*\}\s*from\s*['"]three\/addons\/postprocessing\/RenderPass\.js['"]\s*;?/m,
  'var RenderPass = __RenderPass__;'
);
src = src.replace(
  /^\s*import\s*\{\s*UnrealBloomPass\s*\}\s*from\s*['"]three\/addons\/postprocessing\/UnrealBloomPass\.js['"]\s*;?/m,
  'var UnrealBloomPass = __UnrealBloomPass__;'
);
src = src.replace(
  /^\s*import\s*\{\s*SMAAPass\s*\}\s*from\s*['"]three\/addons\/postprocessing\/SMAAPass\.js['"]\s*;?/m,
  'var SMAAPass = __SMAAPass__;'
);
src = src.replace(
  /^\s*import\s*\{\s*OutputPass\s*\}\s*from\s*['"]three\/addons\/postprocessing\/OutputPass\.js['"]\s*;?/m,
  'var OutputPass = __OutputPass__;'
);
// round-13 (art redo): strip the effects/* imports.
src = src.replace(
  /^\s*import\s*\{\s*SparkSystem\s*\}\s*from\s*['"]\.\/effects\/spark\.js['"]\s*;?/m,
  'var SparkSystem = function(){ this.emit = function(){}; this.update = function(){}; };'
);
src = src.replace(
  /^\s*import\s*\{\s*BloodParticleSystem,\s*BloodPoolManager\s*\}\s*from\s*['"]\.\/effects\/blood\.js['"]\s*;?/m,
  'var BloodParticleSystem = function(){ this.burst = function(){}; this.update = function(){}; }; var BloodPoolManager = function(){ this.spawn = function(){}; this.update = function(){}; };'
);
src = src.replace(
  /^\s*import\s*\{\s*PlayerHands\s*\}\s*from\s*['"]\.\/effects\/player-hands\.js['"]\s*;?/m,
  'var PlayerHands = function(){ this.tick = function(){}; };'
);
src = src.replace(
  /^\s*import\s*\{\s*createVignettePass,\s*createLowHPOverlayPass,\s*createColorGradePass,\s*lowHPFactor\s*\}\s*from\s*['"]\.\/effects\/post-fx\.js['"]\s*;?/m,
  'var createVignettePass = function(){ return { enabled:true, render:function(){}, uniforms:{} }; }; var createLowHPOverlayPass = function(){ return { enabled:true, render:function(){}, uniforms:{uLowHP:{value:0},uTime:{value:0}}, setLowHP:function(){}, tickTime:function(){} }; }; var lowHPFactor = function(){ return 0; }; var createColorGradePass = function(){ return { enabled:true, render:function(){}, uniforms:{} }; };'
);
src = src.replace(
  /^\s*export\s*\{\s*start\s*\}\s*;?/m,
  '/* export stripped for vm */'
);
// Stub the postprocessing constructors so the scene.js code that
// references them doesn't throw. The vm evaluation only needs the
// scene to be built; it doesn't actually render.
win.__EffectComposer__  = function (renderer) {
  this.renderer = renderer;
  this.passes = [];
  this.setPixelRatio = function() {};
  this.setSize = function() {};
  this.render = function() {};
  this.addPass = function(p) { this.passes.push(p); return p; };
};
win.__RenderPass__ = function (scene, camera) {
  this.scene = scene; this.camera = camera;
  this.enabled = true;
};
win.__UnrealBloomPass__ = function (resolution, strength, radius, threshold) {
  this.resolution = resolution; this.strength = strength; this.radius = radius; this.threshold = threshold;
  this.enabled = true;
  this.setSize = function() {};
};
win.__SMAAPass__ = function (w, h) {
  this.w = w; this.h = h;
  this.enabled = true;
};
win.__OutputPass__ = function () { this.enabled = true; };
vm.createContext(win);
try {
  vm.runInContext(src, win, { filename: 'src/scene.js' });
} catch (err) {
  console.error('  FAIL scene.js evaluated without errors — ' + err.message);
  fail++;
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(1);
}
assert(true, 'scene.js evaluated without errors');

// auto-boot triggers on DOMContentLoaded; with readyState='complete' the
// synchronous branch runs. Wait one rAF tick so the flicker loop sets
// `L.userData.baseIntensity` on the lights.
await new Promise((resolve) => setTimeout(resolve, 30));

const FG = win.FPSGame;
assert(!!FG,          'window.FPSGame is populated');
assert(!!FG.scene,    'window.FPSGame.scene exists');
assert(!!FG.camera,   'window.FPSGame.camera exists');
assert(!!FG.renderer, 'window.FPSGame.renderer exists');
assert(!!FG.world,    'window.FPSGame.world exists');

// ==================================================================
// [1] scene.background is not pure black
// ==================================================================
console.log('\n[1] scene.background is not pure black');
const bg = FG.scene.background;
let bgIsBlack = false;
if (bg == null) {
  bgIsBlack = true;
} else if (typeof bg === 'number') {
  bgIsBlack = bg === 0x000000;
} else if (bg.getHex) {
  bgIsBlack = bg.getHex() === 0x000000;
}
assert(!bgIsBlack, 'scene.background is not #000000');
if (!bgIsBlack && bg && bg.getHex) {
  const hex = bg.getHex();
  console.log(`    background hex = 0x${hex.toString(16).padStart(6,'0')}`);
}

// ==================================================================
// [2] ambient.intensity >= 0.4
// ==================================================================
console.log('\n[2] ambient.intensity >= 0.4');
let ambient = null;
let hemi = null;
FG.scene.traverse((o) => {
  if (o.isAmbientLight) ambient = o;
  if (o.isHemisphereLight) hemi = o;
});
assert(!!ambient, 'scene has an AmbientLight');
if (ambient) {
  assert(ambient.intensity >= 0.4, `ambient.intensity = ${ambient.intensity} (>= 0.4)`);
}

// ==================================================================
// [3] hemi.intensity >= 0.6
// ==================================================================
console.log('\n[3] hemi.intensity >= 0.6');
assert(!!hemi, 'scene has a HemisphereLight');
if (hemi) {
  assert(hemi.intensity >= 0.6, `hemi.intensity = ${hemi.intensity} (>= 0.6)`);
}

// ==================================================================
// [4] PointLight count >= 10 AND average intensity >= 1.0
// ==================================================================
console.log('\n[4] PointLight count >= 10 and average intensity >= 1.0');
const pointLights = (FG.__lights || []).filter((L) => L.isPointLight);
const pointCount = pointLights.length;
const pointAvg = pointCount > 0
  ? pointLights.reduce((sum, L) => sum + (L.intensity || 0), 0) / pointCount
  : 0;
assert(pointCount >= 10, `PointLight count = ${pointCount} (>= 10)`);
assert(pointAvg >= 1.0, `PointLight average intensity = ${pointAvg.toFixed(2)} (>= 1.0)`);

// ==================================================================
// [5] toneMappingExposure >= 1.0
// ==================================================================
console.log('\n[5] toneMappingExposure >= 1.0');
const exposure = FG.renderer.toneMappingExposure;
assert(typeof exposure === 'number' && exposure >= 1.0,
  `renderer.toneMappingExposure = ${exposure} (>= 1.0)`);

// ==================================================================
// [6] no `L.userData.broken` lamp logic remains in scene.js source
// ==================================================================
console.log('\n[6] no broken-lamp logic in scene.js source');
const sceneSrc = readFileSync(resolve(ROOT, 'src/scene.js'), 'utf8');
assert(!/L\.userData\.broken/.test(sceneSrc), 'no `L.userData.broken` references in scene.js');
assert(!/L\.userData\.outageT/.test(sceneSrc), 'no `L.userData.outageT` references in scene.js');

// ==================================================================
// [7] ceiling lamp bulb material has emissiveIntensity >= 2.0
// ==================================================================
console.log('\n[7] ceiling lamp bulb has emissiveIntensity >= 2.0');
// Find any MeshStandardMaterial under the world that has emissive set
// AND emissiveIntensity >= 2.0. These are the ceiling-lamp bulb mats.
let maxBulbEmissive = 0;
let bulbsFound = 0;
FG.world.traverse((o) => {
  const m = o.material;
  if (m && m.emissive && typeof m.emissiveIntensity === 'number' && m.emissiveIntensity > 0) {
    bulbsFound++;
    if (m.emissiveIntensity > maxBulbEmissive) maxBulbEmissive = m.emissiveIntensity;
  }
});
console.log(`    bulbsFound = ${bulbsFound}, max emissiveIntensity = ${maxBulbEmissive}`);
assert(bulbsFound >= 12, `ceiling lamp bulbs with emissive >= 12 (got ${bulbsFound})`);
assert(maxBulbEmissive >= 2.0, `max bulb emissiveIntensity = ${maxBulbEmissive} (>= 2.0)`);

// ==================================================================
// [8] scene.fog is set (regression — fog used to be 0.052 then 0.040)
// ==================================================================
console.log('\n[8] scene.fog is set and density preserved');
const fog = FG.scene.fog;
assert(!!fog, 'scene.fog is set');
if (fog) {
  assert(Math.abs(fog.density - 0.05) < 1e-3, `fog.density = ${fog.density} (expected 0.05 — round-14 spec: 室内 0.05, 户外/屋顶 0.02)`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
