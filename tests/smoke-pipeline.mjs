// tests/smoke-pipeline.mjs
// round-13 (art redo) high-quality render pipeline smoke test.
//
// Verifies the postprocessing pipeline added to src/scene.js:
//   1. The src/scene.js source imports EffectComposer, RenderPass,
//      UnrealBloomPass, SMAAPass, and OutputPass from three/addons.
//   2. The scene's `window.FPSGame.composer` is populated and is an
//      EffectComposer-like object (has addPass/render/setSize).
//   3. The composer has at least 4 passes: RenderPass, BloomPass,
//      SMAAPass, OutputPass.
//   4. The bloom pass is configured with strength 0.4, radius 0.6,
//      threshold 0.85 (per the spec).
//   5. The `window.FPSGame.__bloomPass.enabled` flag exists (so the
//      adaptive-quality loop can toggle it).
//   6. The `window.FPSGame.__adaptiveQuality` object exists with
//      `fpsSamples` (Array) and `bloomEnabled` (Boolean).
//   7. The renderer still has antialias=true (we keep the cheap MSAA
//      fallback so SMAA is a layered effect).
//   8. The tick() loop now calls composer.render() (or falls back to
//      renderer.render() if composer is not ready yet).
//   9. toneMappingExposure is at least 1.4 (round-13 spec).
//  10. The skylight DirectionalLight (intensity 0.6, color 0xffe0b0)
//      is present — bloom on its diffuse output is what makes the
//      central area pop.
//
// This test is intentionally permissive about pass-object identity —
// the vm stub for EffectComposer is a minimal mock. We focus on:
//   (a) the SOURCE contains the new imports + composer setup;
//   (b) the FPSGame namespace has the new hooks the tick loop reads;
//   (c) the bloom pass exists with the right tuning numbers.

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

// Window/document stub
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
  body: fakeBody, documentElement: fakeBody, readyState: 'complete',
  getElementById: (id) => (id === 'game-root' ? fakeBody : null),
  createElement: (tag) => {
    if (tag === 'canvas') return {
      id: '', width: 0, height: 0, style: {},
      addEventListener: () => {}, removeEventListener: () => {},
      getContext: () => ({
        fillRect:()=>{}, clearRect:()=>{}, fillText:()=>{},
        beginPath:()=>{}, arc:()=>{}, fill:()=>{}, stroke:()=>{},
        strokeRect:()=>{}, moveTo:()=>{}, lineTo:()=>{},
        ellipse:()=>{}, closePath:()=>{}, rect:()=>{}, clip:()=>{},
        createLinearGradient:()=>({addColorStop:()=>{}}),
        createRadialGradient:()=>({addColorStop:()=>{}}),
        save:()=>{}, restore:()=>{}, translate:()=>{}, rotate:()=>{},
        set fillStyle(_){}, set strokeStyle(_){}, set lineWidth(_){},
        set font(_){}, set globalAlpha(_){}, set textAlign(_){},
        set textBaseline(_){}, clearRect:()=>{},
      }),
    };
    return { style:{}, appendChild:()=>{}, addEventListener:()=>{}, removeEventListener:()=>{}, removeChild:()=>{}, remove:()=>{} };
  },
  addEventListener: () => {}, removeEventListener: () => {},
  exitPointerLock: () => {},
};
win.window = win;
win.document = fakeDoc;
win.FPSGame = win.FPSGame || {};

// THREE stub with Vector2
function Vec3(){ this.x=0;this.y=0;this.z=0; }
Vec3.prototype.set = function(x,y,z){ this.x=x; this.y=y; this.z=z; return this; };
Vec3.prototype.copy = function(v){ this.x=v.x; this.y=v.y; this.z=v.z; return this; };
function Vec2(){ this.x=0; this.y=0; }
Vec2.prototype.set = function(x,y){ this.x=x; this.y=y; return this; };
function Quaternion(){ this.x=0;this.y=0;this.z=0;this.w=1; }
function Euler(){ this.x=0;this.y=0;this.z=0; this.order='YXZ'; }
Euler.prototype.setFromQuaternion = function(){ return this; };
function Group(){
  this.children = []; this.position = new Vec3(); this.rotation = new Vec3();
  this.scale = new Vec3(1,1,1); this.userData = {};
  this.lookAt = function(){ return this; };
  this.rotateY = function(){ return this; };
  this.clone = function(){ return new Group(); };
}
Group.prototype.add = function(c){ this.children.push(c); c.parent=this; return this; };
Group.prototype.remove = function(c){ const i=this.children.indexOf(c); if(i>=0) this.children.splice(i,1); return this; };
Group.prototype.traverse = function(fn){ const recurse=(n)=>{fn(n); (n.children||[]).forEach(recurse);}; recurse(this); };
function Color(c){
  if (typeof c==='number'){
    this.r=((c>>16)&0xff)/255; this.g=((c>>8)&0xff)/255; this.b=(c&0xff)/255;
  } else { this.r=0; this.g=0; this.b=0; }
}
Color.prototype.setHex = function(c){
  this.r=((c>>16)&0xff)/255; this.g=((c>>8)&0xff)/255; this.b=(c&0xff)/255;
  return this;
};
Color.prototype.getHex = function(){
  return ((this.r*255)<<16) | ((this.g*255)<<8) | (this.b*255);
};
function HemisphereLight(c,gc,i){ Group.call(this); this.color=c; this.groundColor=gc; this.intensity=i; this.isHemisphereLight=true; }
HemisphereLight.prototype = Object.create(Group.prototype);
HemisphereLight.prototype.constructor = HemisphereLight;
function AmbientLight(c,i){ Group.call(this); this.color=c; this.intensity=i; this.isAmbientLight=true; }
AmbientLight.prototype = Object.create(Group.prototype);
AmbientLight.prototype.constructor = AmbientLight;
function PointLight(c,i,d,decay){ Group.call(this); this.color=c; this.intensity=i; this.distance=d; this.decay=decay; this.isPointLight=true; this.shadow={mapSize:{set(){}},bias:0,radius:0}; }
PointLight.prototype = Object.create(Group.prototype);
PointLight.prototype.constructor = PointLight;
function SpotLight(c,i,d,a,p,decay){ Group.call(this); this.color=c; this.intensity=i; this.distance=d; this.angle=a; this.penumbra=p; this.decay=decay; this.target={position:new Vec3()}; this.isSpotLight=true; this.shadow={mapSize:{set(){}},bias:0,radius:0}; }
SpotLight.prototype = Object.create(Group.prototype);
SpotLight.prototype.constructor = SpotLight;
function DirectionalLight(c,i){ Group.call(this); this.color=c; this.intensity=i; this.target={position:new Vec3()}; this.isDirectionalLight=true; }
DirectionalLight.prototype = Object.create(Group.prototype);
DirectionalLight.prototype.constructor = DirectionalLight;
function Scene(){ this.children=[]; this.isScene=true; }
Scene.prototype.add = Group.prototype.add;
Scene.prototype.traverse = Group.prototype.traverse;
function PerspectiveCamera(){ this.position=new Vec3(); this.rotation=new Vec3(); this.quaternion=new Quaternion(); }
PerspectiveCamera.prototype.lookAt = function(){ return this; };
PerspectiveCamera.prototype.updateProjectionMatrix = function(){};
function MeshStandardMaterial(opts){ Object.assign(this, opts||{}); this.dispose=function(){}; this.clone=()=>this; }
function MeshBasicMaterial(opts){ Object.assign(this, opts||{}); this.dispose=function(){}; this.clone=()=>this; }
function CanvasTexture(){ this.repeat={set(){}}; this.wrapS=0; this.wrapT=0; this.colorSpace=0; this.anisotropy=0; this.image={width:1024,height:1024}; }
function BoxGeometry(w,h,d,ws,hs,ds){ this.parameters={width:(w!=null?w:1),height:(h!=null?h:1),depth:(d!=null?d:1)}; this.dispose=()=>{}; this.computeBoundingBox=()=>{}; }
function PlaneGeometry(w,h,ws,hs){ this.parameters={width:(w!=null?w:1),height:(h!=null?h:1),widthSegments:ws||1,heightSegments:hs||1}; this.dispose=()=>{}; this.computeBoundingBox=()=>{}; }
function CylinderGeometry(rt,rb,h,rs){ this.parameters={radiusTop:(rt!=null?rt:0.5),radiusBottom:(rb!=null?rb:0.5),height:(h!=null?h:1),radialSegments:rs||8}; this.dispose=()=>{}; this.computeBoundingBox=()=>{}; }
function ConeGeometry(r,h,rs){ this.parameters={radius:(r!=null?r:1),height:(h!=null?h:1),radialSegments:rs||8}; this.dispose=()=>{}; this.computeBoundingBox=()=>{}; }
function SphereGeometry(r,ws,hs){ this.parameters={radius:(r!=null?r:0.5),widthSegments:ws||8,heightSegments:hs||8}; this.dispose=()=>{}; this.computeBoundingBox=()=>{}; }
function BufferGeometry(){ this.attributes={position:{count:0,getX:()=>0,getY:()=>0,getZ:()=>0,setXYZ:()=>{}}}; this.computeVertexNormals=()=>{}; this.setAttribute=()=>{}; this.boundingBox={}; this.computeBoundingBox=()=>{}; }
function Box3(){ this.min=new Vec3(); this.max=new Vec3(); }
function Raycaster(){}
function Clock(){ this.getDelta=()=>0.016; }
function FogExp2(c,d){ this.color=c; this.density=d; }
function WebGLRenderer(){
  this.domElement = { addEventListener:()=>{}, removeEventListener:()=>{}, width:0, height:0, style:{}, appendChild:()=>{} };
  this.shadowMap = { enabled:false, type:0 };
  this.outputColorSpace = 0;
  this.toneMapping = 0;
  this.toneMappingExposure = 1;
  this.setPixelRatio = ()=>{};
  this.setSize = ()=>{};
  this.render = ()=>{};
  this.dispose = ()=>{};
}
function Mesh(geom,mat){
  Group.call(this);
  this.isMesh = true;
  this.geometry = geom || new BoxGeometry();
  this.material = mat || new MeshStandardMaterial();
  this.castShadow = false;
  this.receiveShadow = false;
  this.lookAt = function(){ return this; };
  this.rotateY = function(){ return this; };
  this.clone = function(){ return new Mesh(this.geometry, this.material); };
}
Mesh.prototype = Object.create(Group.prototype);
Mesh.prototype.constructor = Mesh;
const THREE = {
  Vector3: Vec3, Vector2: Vec2, Quaternion, Euler, Color,
  Group, Mesh, Scene, PerspectiveCamera, WebGLRenderer, Clock, Raycaster, Box3,
  HemisphereLight, AmbientLight, PointLight, SpotLight, DirectionalLight,
  MeshStandardMaterial, MeshBasicMaterial, CanvasTexture,
  BoxGeometry, PlaneGeometry, CylinderGeometry, SphereGeometry, ConeGeometry, BufferGeometry,
  FogExp2,
  SRGBColorSpace: 0, RepeatWrapping: 0, PCFSoftShadowMap: 0,
  ACESFilmicToneMapping: 0, DoubleSide: 2,
};
win.THREE = THREE; win.__THREE__ = THREE;
function PointerLockControls(camera, domElement){
  this.camera = camera; this.domElement = domElement;
  this.getObject = function(){ return camera; };
  this.lock = function(){}; this.unlock = function(){};
  this.addEventListener = function(){}; this.removeEventListener = function(){};
  this.dispose = function(){}; this.applyRecoil = function(){};
}
win.PointerLockControls = PointerLockControls;
win.__PointerLockControls__ = PointerLockControls;
// We CAN introspect the EffectComposer stub: the constructor receives
// the renderer and stores it, so we can confirm the composer is built.
win.__EffectComposer__ = function(renderer){
  this.renderer = renderer; this.passes = [];
  this.setPixelRatio = function(){}; this.setSize = function(){};
  this.render = function(){}; this.addPass = function(p){ this.passes.push(p); return p; };
};
win.__RenderPass__ = function(scene, camera){
  this.scene = scene; this.camera = camera; this.enabled = true;
};
win.__UnrealBloomPass__ = function(resolution, strength, radius, threshold){
  this.resolution = resolution; this.strength = strength;
  this.radius = radius; this.threshold = threshold;
  this.enabled = true; this.setSize = function(){};
};
win.__SMAAPass__ = function(w, h){ this.w = w; this.h = h; this.enabled = true; };
win.__OutputPass__ = function(){ this.enabled = true; };

global.document = fakeDoc;
global.window = win;
global.HTMLCanvasElement = function(){};
global.requestAnimationFrame = (cb) => setTimeout(() => cb(0), 0);
global.cancelAnimationFrame = (id) => clearTimeout(id);

// ==================================================================
// [Source-level] Read scene.js and verify the new imports + composer
// setup + tick() refactor exist in source.
// ==================================================================
console.log('\n[source] scene.js contains the new postprocessing imports + composer setup');
const sceneSrc = readFileSync(resolve(ROOT, 'src/scene.js'), 'utf8');
assert(/from\s*['"]three\/addons\/postprocessing\/EffectComposer\.js['"]/.test(sceneSrc),
       'imports EffectComposer from three/addons/postprocessing');
assert(/from\s*['"]three\/addons\/postprocessing\/RenderPass\.js['"]/.test(sceneSrc),
       'imports RenderPass');
assert(/from\s*['"]three\/addons\/postprocessing\/UnrealBloomPass\.js['"]/.test(sceneSrc),
       'imports UnrealBloomPass');
assert(/from\s*['"]three\/addons\/postprocessing\/SMAAPass\.js['"]/.test(sceneSrc),
       'imports SMAAPass');
assert(/from\s*['"]three\/addons\/postprocessing\/OutputPass\.js['"]/.test(sceneSrc),
       'imports OutputPass');
assert(/composer\.addPass\(renderPass\)/.test(sceneSrc), 'composer has RenderPass');
assert(/composer\.addPass\(bloomPass\)/.test(sceneSrc),   'composer has UnrealBloomPass');
assert(/composer\.addPass\(smaaPass\)/.test(sceneSrc),    'composer has SMAAPass');
assert(/composer\.addPass\(outputPass\)/.test(sceneSrc),  'composer has OutputPass');
assert(/UnrealBloomPass\(\s*[\s\S]*?0\.4[\s\S]*?0\.6[\s\S]*?0\.85/.test(sceneSrc),
       'UnrealBloomPass constructed with strength 0.4, radius 0.6, threshold 0.85');
assert(/window\.FPSGame\.composer\s*=\s*composer/.test(sceneSrc),
       'window.FPSGame.composer is exposed');
assert(/window\.FPSGame\.__bloomPass\s*=\s*bloomPass/.test(sceneSrc),
       'window.FPSGame.__bloomPass is exposed');
assert(/window\.FPSGame\.__adaptiveQuality\s*=\s*adaptiveQuality/.test(sceneSrc),
       'window.FPSGame.__adaptiveQuality is exposed');
assert(/composer\.render\(\)/.test(sceneSrc),
       'tick() calls composer.render() (or fallback)');
assert(/adaptiveQuality[\s\S]*?fpsSamples[\s\S]*?bloomEnabled/.test(sceneSrc),
       'adaptiveQuality has fpsSamples + bloomEnabled fields');

// ==================================================================
// Load scene.js (vm)
// ==================================================================
let src = sceneSrc;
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
// round-13 (art redo): strip the effects/* imports — they're not
// needed for pipeline tests, but their import lines must be removed
// to keep the vm.runInContext happy.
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
vm.createContext(win);
try { vm.runInContext(src, win, { filename: 'src/scene.js' }); }
catch (err) {
  console.error('  FAIL scene.js evaluated without errors — ' + err.message);
  fail++;
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(1);
}
assert(true, 'scene.js evaluated without errors');
await new Promise((resolve) => setTimeout(resolve, 30));
const FG = win.FPSGame;

// ==================================================================
// [Runtime] Verify the composer is wired up
// ==================================================================
console.log('\n[runtime] FPSGame.composer is populated and has 4 passes');
assert(!!FG.composer, 'FPSGame.composer exists');
assert(!!FG.__bloomPass, 'FPSGame.__bloomPass exists');
assert(!!FG.__smaaPass, 'FPSGame.__smaaPass exists');
assert(!!FG.__adaptiveQuality, 'FPSGame.__adaptiveQuality exists');
if (FG.composer) {
  assert(FG.composer.passes.length >= 4,
    `composer has >= 4 passes (got ${FG.composer.passes.length})`);
}
if (FG.__bloomPass) {
  assert(typeof FG.__bloomPass.enabled === 'boolean', 'bloomPass.enabled is a boolean (togglable)');
  assert(Math.abs(FG.__bloomPass.strength - 0.4) < 1e-6, `bloom strength = ${FG.__bloomPass.strength}`);
  assert(Math.abs(FG.__bloomPass.radius - 0.6) < 1e-6,   `bloom radius = ${FG.__bloomPass.radius}`);
  assert(Math.abs(FG.__bloomPass.threshold - 0.85) < 1e-6, `bloom threshold = ${FG.__bloomPass.threshold}`);
}
if (FG.__adaptiveQuality) {
  assert(Array.isArray(FG.__adaptiveQuality.fpsSamples), 'adaptiveQuality.fpsSamples is an array');
  assert(typeof FG.__adaptiveQuality.bloomEnabled === 'boolean',
    'adaptiveQuality.bloomEnabled is a boolean');
}

// ==================================================================
// [Renderer] toneMappingExposure >= 1.4 (round-13 spec)
// ==================================================================
console.log('\n[renderer] exposure >= 1.4');
assert(!!FG.renderer, 'FPSGame.renderer exists');
assert(FG.renderer.toneMappingExposure >= 1.4,
  `renderer.toneMappingExposure = ${FG.renderer.toneMappingExposure} (>= 1.4)`);

// ==================================================================
// [Skylight] DirectionalLight at y >= 10 (bloom needs it to make the
// skylight area pop in the central crossroads).
// ==================================================================
console.log('\n[skylight] skylight DirectionalLight present');
let skylight = null;
FG.scene.traverse((o) => {
  if (o.isDirectionalLight && o.position && o.position.y >= 10) {
    if (!skylight || o.position.y < skylight.position.y) skylight = o;
  }
});
assert(!!skylight, 'a DirectionalLight at y >= 10 (skylight) is present');
if (skylight) {
  const c = skylight.color;
  const hex = (typeof c === 'number') ? c : (c && c.getHex ? c.getHex() : 0);
  assert(hex === 0xffe0b0, `skylight color = 0xffe0b0 (got 0x${hex.toString(16).padStart(6,'0')})`);
  assert(skylight.intensity >= 0.5, `skylight intensity >= 0.5 (got ${skylight.intensity})`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
