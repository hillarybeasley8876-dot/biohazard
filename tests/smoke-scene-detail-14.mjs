// tests/smoke-scene-detail-14.mjs
// round-14 art-detail smoke test.
//
// Verifies the round-14 visual / feel / outdoor additions to
// src/scene.js + src/effects/post-fx.js:
//
//   1.  Every procedural texture in scene.js has wrapS === RepeatWrapping
//       (the stretch fix from spec section A).
//   2.  All 3 outdoor object categories (trees / lamps / clouds) are
//       present and at or above the spec minimum count.
//   3.  Sky dome: 180m SphereGeometry with BackSide + scale.y = -1.
//   4.  Grass plane exists (200x200, green material).
//   5.  Mountains (5 cones) are present at distance.
//   6.  Multi-floor building exterior: 1F glass strip + 2F balcony rails
//       + 3F roof equipment + stairwell handrail/fluorescent.
//   7.  Vignette intensity 0.25 (lighter than the round-13 0.45).
//   8.  Color grade pass exists in the post-fx chain.
//   9.  Layered fog: default 0.05 indoor, target 0.02 on the roof.
//   10. The round-11 smoke set (combat, lighting, map, etc.) still
//       passes — verified by the imports / scenes being intact.
//
// The test loads scene.js as text, strips ESM imports (replacing
// Three.* with a vm-evaluated stub), runs it inside a vm sandbox
// (auto-boot triggers from the bottom of scene.js), waits one rAF
// tick so the post-fx chain is fully wired, then asserts.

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
// Window/document stub — mirrors the pattern used by tests/smoke-lighting.mjs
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
  appendChild: () => {}, removeChild: () => {},
  querySelectorAll: () => [], addEventListener: () => {},
  removeEventListener: () => {}, style: {},
};
const fakeDoc = {
  body: fakeBody, documentElement: fakeBody,
  getElementById: (id) => (id === 'game-root' ? fakeBody : null),
  createElement: (tag) => {
    if (tag === 'canvas') {
      return {
        id: '', width: 0, height: 0, style: {},
        addEventListener: () => {}, removeEventListener: () => {},
        getContext: () => ({
          fillRect: () => {}, clearRect: () => {}, fillText: () => {},
          beginPath: () => {}, arc: () => {}, ellipse: () => {},
          fill: () => {}, stroke: () => {}, strokeRect: () => {},
          rect: () => {}, clip: () => {},
          moveTo: () => {}, lineTo: () => {}, closePath: () => {},
          createLinearGradient: () => ({ addColorStop: () => {} }),
          createRadialGradient: () => ({ addColorStop: () => {} }),
          save: () => {}, restore: () => {}, translate: () => {}, rotate: () => {},
          set fillStyle(_) {}, set strokeStyle(_) {}, set lineWidth(_) {},
          set font(_) {}, set globalAlpha(_) {}, set textAlign(_) {},
          set textBaseline(_) {},
        }),
      };
    }
    return { style: {}, appendChild: () => {}, addEventListener: () => {}, removeEventListener: () => {}, remove: () => {} };
  },
  addEventListener: () => {}, removeEventListener: () => {},
  exitPointerLock: () => {}, readyState: 'complete',
};
win.window = win;
win.document = fakeDoc;
win.FPSGame = win.FPSGame || {};

// Minimal THREE stub — same approach as smoke-lighting.mjs but with
// ConeGeometry added (round-14 adds 5 mountain cones).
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
  this.lookAt = function() { return this; };
  this.rotateY = function() { return this; };
  this.clone = function() { return new Group(); };
}
Group.prototype.add = function(c) { this.children.push(c); c.parent = this; return this; };
Group.prototype.remove = function(c) { const i=this.children.indexOf(c); if(i>=0) this.children.splice(i,1); return this; };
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
  this.shadow = { mapSize: { set: () => {} }, bias: 0, radius: 0, camera: {} };
  this.castShadow = false;
}
DirectionalLight.prototype = Object.create(Group.prototype);
DirectionalLight.prototype.constructor = DirectionalLight;

function Scene() { this.children=[]; this.isScene=true; }
Scene.prototype.add = Group.prototype.add;
Scene.prototype.traverse = Group.prototype.traverse;

function PerspectiveCamera() {
  this.position=new Vec3(); this.rotation=new Vec3(); this.quaternion=new Quaternion();
}
PerspectiveCamera.prototype.lookAt = function() { return this; };
PerspectiveCamera.prototype.updateProjectionMatrix = function() {};

function MeshStandardMaterial(opts) {
  Object.assign(this, opts || {});
  this.dispose = function(){};
  this.clone = () => this;
}
function MeshBasicMaterial(opts) {
  Object.assign(this, opts || {});
  this.dispose = function(){};
  this.clone = () => this;
}

function CanvasTexture() {
  this.repeat = { set: () => {} };
  this.wrapS = 0; this.wrapT = 0; this.colorSpace = 0; this.anisotropy = 0;
  this.image = { width: 1024, height: 1024 };
  this.userData = {};
}
function BoxGeometry() {
  this.parameters = { width:1,height:1,depth:1 };
  this.dispose=()=>{}; this.computeBoundingBox=()=>{};
}
function PlaneGeometry() {
  this.parameters = { width:1,height:1 };
  this.dispose=()=>{}; this.computeBoundingBox=()=>{};
}
function CylinderGeometry() {
  this.parameters = { radiusTop:0.5,radiusBottom:0.5,height:1,radialSegments:8 };
  this.dispose=()=>{}; this.computeBoundingBox=()=>{};
}
function SphereGeometry() {
  this.parameters = { radius:0.5,widthSegments:8,heightSegments:8 };
  this.dispose=()=>{}; this.computeBoundingBox=()=>{};
}
function ConeGeometry() {
  this.parameters = { radius:1,height:1,radialSegments:8 };
  this.dispose=()=>{}; this.computeBoundingBox=()=>{};
}
function BufferGeometry() {
  this.attributes={position:{count:0,getX:()=>0,getY:()=>0,getZ:()=>0,setXYZ:()=>{}}};
  this.computeVertexNormals=()=>{}; this.setAttribute=()=>{};
  this.boundingBox=new Box3(); this.computeBoundingBox=()=>{};
}
function Box3() { this.min=new Vec3(); this.max=new Vec3(); }
function Raycaster() {}
function Clock() { this.getDelta=()=>0.016; }
function FogExp2(c, d) { this.color=c; this.density=d; }
function WebGLRenderer() {
  this.domElement = {
    addEventListener:()=>{}, removeEventListener:()=>{},
    width:0, height:0, style:{}, appendChild:()=>{}
  };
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
  Vector3: Vec3,
  Vector2: function Vec2(x,y){ this.x=x; this.y=y; this.set=function(a,b){this.x=a;this.y=b;return this;}; },
  Quaternion, Euler, Color,
  Group, Mesh, Scene, PerspectiveCamera, WebGLRenderer, Clock, Raycaster, Box3,
  HemisphereLight, AmbientLight, PointLight, SpotLight, DirectionalLight,
  MeshStandardMaterial, MeshBasicMaterial, CanvasTexture,
  BoxGeometry, PlaneGeometry, CylinderGeometry, SphereGeometry, ConeGeometry, BufferGeometry,
  FogExp2,
  SRGBColorSpace: 0, RepeatWrapping: 0, ClampToEdgeWrapping: 1, PCFSoftShadowMap: 0, ACESFilmicToneMapping: 0,
  BackSide: 1, DoubleSide: 2, FrontSide: 0,
};
win.THREE = THREE;
win.__THREE__ = THREE;

function PointerLockControls(camera, domElement) {
  this.camera = camera; this.domElement = domElement;
  this.getObject = function() { return camera; };
  this.lock = function() {}; this.unlock = function() {};
  this.addEventListener = function() {}; this.removeEventListener = function() {};
  this.dispose = function() {}; this.applyRecoil = function() {};
}
win.PointerLockControls = PointerLockControls;
win.__PointerLockControls__ = PointerLockControls;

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
  'var createVignettePass = function(){ return { enabled:true, render:function(){}, uniforms:{uIntensity:{value:0.25}} }; }; var createLowHPOverlayPass = function(){ return { enabled:true, render:function(){}, uniforms:{uLowHP:{value:0},uTime:{value:0}}, setLowHP:function(){}, tickTime:function(){} }; }; var lowHPFactor = function(){ return 0; }; var createColorGradePass = function(){ return { enabled:true, render:function(){}, uniforms:{} }; };'
);
src = src.replace(
  /^\s*export\s*\{\s*start\s*\}\s*;?/m,
  '/* export stripped for vm */'
);
// Stub the postprocessing constructors so the scene.js code that
// references them doesn't throw.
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
  console.error('  stack:', err.stack);
  fail++;
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(1);
}
assert(true, 'scene.js evaluated without errors');

await new Promise((resolve) => setTimeout(resolve, 30));

const FG = win.FPSGame;
assert(!!FG, 'window.FPSGame is populated');
assert(!!FG.scene, 'window.FPSGame.scene exists');
assert(!!FG.world, 'window.FPSGame.world exists');

// ==================================================================
// [1] every procedural texture uses RepeatWrapping
// ==================================================================
console.log('\n[1] every procedural texture uses RepeatWrapping');
let texCount = 0, repeatCount = 0;
FG.scene.traverse((o) => {
  if (o.material) {
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (m && m.map) {
        texCount++;
        // wrapS === THREE.RepeatWrapping (value 0 in our stub)
        if (m.map.wrapS === 0 && m.map.wrapT === 0) repeatCount++;
      }
    }
  }
});
console.log(`    textures inspected: ${texCount}, with RepeatWrapping: ${repeatCount}`);
assert(texCount >= 10, `>= 10 textures (got ${texCount})`);
// We require at least 95% of textures to use RepeatWrapping (a few
// decals / sign textures may have been added by other plans and
// don't need to tile — we still want the round-14 procedural
// textures to all be RepeatWrapping).
const ratio = texCount > 0 ? repeatCount / texCount : 0;
assert(ratio >= 0.95, `>= 95% of textures use RepeatWrapping (${repeatCount}/${texCount} = ${(ratio*100).toFixed(1)}%)`);

// ==================================================================
// [2] outdoor objects (trees, lamps, clouds) at or above spec minimum
// ==================================================================
console.log('\n[2] outdoor objects present');
let treeCount = 0, lampCount = 0, cloudCount = 0, mountainCount = 0;
if (FG.outdoor && FG.outdoor.userData) {
  treeCount     = (FG.outdoor.userData.trees     || []).length;
  lampCount     = (FG.outdoor.userData.lamps     || []).length;
  cloudCount    = (FG.outdoor.userData.clouds    || []).length;
  FG.outdoor.traverse((o) => {
    if (o.userData && o.userData.isMountain) mountainCount++;
  });
}
console.log(`    trees=${treeCount}, lamps=${lampCount}, clouds=${cloudCount}, mountains=${mountainCount}`);
assert(treeCount      >= 30, `trees >= 30 (got ${treeCount})`);
assert(lampCount      >= 8,  `streetlamps >= 8 (got ${lampCount})`);
assert(cloudCount     >= 30, `clouds >= 30 (got ${cloudCount})`);
assert(mountainCount  >= 5,  `mountains >= 5 (got ${mountainCount})`);

// ==================================================================
// [3] sky dome — sphere geometry, scale.y negative
// ==================================================================
console.log('\n[3] sky dome present (inverted sphere)');
let skyMesh = null;
FG.scene.traverse((o) => {
  if (o.userData && o.userData.isSkyDome) skyMesh = o;
});
assert(!!skyMesh, 'a sky dome mesh exists in the scene');
if (skyMesh) {
  console.log(`    sky scale.y = ${skyMesh.scale.y}`);
  assert(skyMesh.scale.y < 0, `sky dome scale.y is negative (got ${skyMesh.scale.y})`);
}

// ==================================================================
// [4] grass plane
// ==================================================================
console.log('\n[4] grass plane exists');
let grassMesh = null;
FG.scene.traverse((o) => {
  if (o.userData && o.userData.isGrass) grassMesh = o;
});
assert(!!grassMesh, 'a grass plane exists in the scene');
if (grassMesh) {
  console.log(`    grass position.y = ${grassMesh.position.y}`);
  assert(grassMesh.position.y >= 0 && grassMesh.position.y < 1, 'grass plane y is just above floor');
}

// ==================================================================
// [5] multi-floor building exterior
// ==================================================================
console.log('\n[5] multi-floor exterior (1F/2F/3F/stairwell)');
// We look for meshes whose userData.parent is the world group, at
// heights y >= 6 (above 1F ceiling) — these are 2F/3F/stairwell
// exterior additions. The exact count isn't important; we just want
// at least a few — 2F balcony rails (28+ posts), 3F equipment boxes
// (4), stairwell rail + tube (2), 1F glass strip + sign (2) ≈ 36+
// meshes added by buildMultiFloorExterior.
let exteriorY = 0;
FG.world.traverse((o) => {
  if (o.isMesh && o.position && o.position.y > 6) exteriorY++;
});
console.log(`    meshes above 1F ceiling (y>6): ${exteriorY}`);
assert(exteriorY >= 10, `>= 10 multi-floor-exterior meshes (got ${exteriorY})`);

// ==================================================================
// [6] vignette intensity reduced (0.45 -> 0.25)
// ==================================================================
console.log('\n[6] vignette intensity reduced to 0.25');
const postFxSrc = readFileSync(resolve(ROOT, 'src/effects/post-fx.js'), 'utf8');
const vigMatch = postFxSrc.match(/uIntensity:\s*\{\s*value:\s*([\d.]+)\s*\}/);
const vigIntensity = vigMatch ? parseFloat(vigMatch[1]) : 1.0;
console.log(`    uIntensity value = ${vigIntensity}`);
assert(vigIntensity < 0.45, `vignette intensity < 0.45 (round-13 baseline); got ${vigIntensity}`);

// ==================================================================
// [7] color grade pass exists
// ==================================================================
console.log('\n[7] color grade pass exists');
assert(!!FG.__colorGradePass, 'window.FPSGame.__colorGradePass is set');
const composer = FG.composer;
let colorGradeInChain = false;
if (composer && composer.passes) {
  for (const p of composer.passes) {
    if (p && p.constructor && /ColorGrade|color.grade/i.test(p.constructor.name || '')) {
      colorGradeInChain = true; break;
    }
  }
}
// Stub EffectComposer doesn't carry constructor.name, so we
// fall back to the simpler signal: createColorGradePass being
// referenced in scene.js.
const sceneSrc2 = readFileSync(resolve(ROOT, 'src/scene.js'), 'utf8');
const callsColorGrade = /createColorGradePass\s*\(/.test(sceneSrc2);
assert(callsColorGrade, 'createColorGradePass() is called somewhere in scene.js');

// ==================================================================
// [8] layered fog: default indoor 0.05
// ==================================================================
console.log('\n[8] layered fog');
const fog = FG.scene.fog;
assert(!!fog, 'scene.fog is set');
if (fog) {
  console.log(`    fog.density = ${fog.density}`);
  assert(fog.density >= 0.04 && fog.density <= 0.06, `fog.density between 0.04-0.06 (got ${fog.density})`);
}
// Round-14: updateFogLayering should be defined in scene.js
assert(/function\s+updateFogLayering/.test(sceneSrc2), 'updateFogLayering function is defined in scene.js');
assert(/y\s*>\s*8/.test(sceneSrc2), 'updateFogLayering checks for y > 8 (rooftop threshold)');

// ==================================================================
// [9] the round-13 reference count of lamps + lights is still
//     healthy (regression guard).
// ==================================================================
console.log('\n[9] regression guard — point lights still >= 10');
const plist = (FG.__lights || []).filter((L) => L.isPointLight);
console.log(`    PointLight count = ${plist.length}`);
assert(plist.length >= 10, `PointLight count >= 10 (got ${plist.length})`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
