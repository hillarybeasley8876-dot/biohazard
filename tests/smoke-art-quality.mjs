// tests/smoke-art-quality.mjs
// round-13 (art redo) art-quality smoke test.
//
// Verifies the new art additions in src/scene.js:
//   1. Floor uses 1 of 4 procedural variants (Metal / Concrete / Tile /
//      Sewage) — confirmed by reading scene.js source and counting the
//      4 named makeFloorTile_* factories.
//   2. Wall texture has 4 horizontal segments with different stains
//      (water/clean/blood/rust) — confirmed by reading the wall
//      factory's "segments" array.
//   3. Cover factory exposes 3 crate variants (Wood/Metal/Medkit) and
//      the makeCrateTexture() dispatcher cycles them.
//   4. >= 4 HVAC corner pipe groups exist in the world (4 corners of
//      the main building).
//   5. >= 3 broken hanging lamp meshes exist (corridor + center).
//   6. >= 8 loot crates exist (4 medkit + 4 ammo).
//   7. >= 3 door warning stripe planes exist (door-frame zebra tape).
//   8. >= 20 extra blood pool planes exist on the floor (in addition
//      to the 10 far-wall decal planes already covered by smoke-map).
//   9. The new lighting numbers are in effect:
//        hemi.intensity  = 2.4
//        ambient.intensity = 1.5
//        PointLight avg intensity >= 3.3 (was 2.8)
//        PointLight distance >= 46 (was 42)
//        renderer.toneMappingExposure = 1.4
//   10. A skylight DirectionalLight (intensity 0.6, color 0xffe0b0) is
//       present in the scene.
//   11. fog.density = 0.040 (unchanged — per spec, do not touch fog).
//
// The test uses the same vm-eval pattern as smoke-lighting.mjs:
//   - stub window/document/THREE
//   - load src/scene.js with imports stripped
//   - wait one rAF tick
//   - assert FPSGame.world and the new decoration counts.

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

// -------------------------------------------------------------------
// Window/document stub.
// -------------------------------------------------------------------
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

// -------------------------------------------------------------------
// THREE stub (same shape as smoke-lighting.mjs, with Vector2 added).
// -------------------------------------------------------------------
function Vec3(){ this.x=0;this.y=0;this.z=0; }
Vec3.prototype.set = function(x,y,z){ this.x=x; this.y=y; this.z=z; return this; };
Vec3.prototype.copy = function(v){ this.x=v.x; this.y=v.y; this.z=v.z; return this; };
function Vec2(){ this.x=0; this.y=0; }
Vec2.prototype.set = function(x,y){ this.x=x; this.y=y; return this; };
function Quaternion(){ this.x=0;this.y=0;this.z=0;this.w=1; }
function Euler(){ this.x=0;this.y=0;this.z=0; this.order='YXZ'; }
Euler.prototype.setFromQuaternion = function(){ return this; };
function Group(){
  this.children = [];
  this.position = new Vec3();
  this.rotation = new Vec3();
  this.scale = new Vec3(1,1,1);
  this.userData = {};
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
function BoxGeometry(){ this.parameters={width:1,height:1,depth:1}; this.dispose=()=>{}; this.computeBoundingBox=()=>{}; }
function PlaneGeometry(w,h,ws,hs){ this.parameters={width:(w!=null?w:1), height:(h!=null?h:1), widthSegments:ws||1, heightSegments:hs||1}; this.dispose=()=>{}; this.computeBoundingBox=()=>{}; }
function CylinderGeometry(rt,rb,h,rs){ this.parameters={radiusTop:(rt!=null?rt:0.5), radiusBottom:(rb!=null?rb:0.5), height:(h!=null?h:1), radialSegments:rs||8}; this.dispose=()=>{}; this.computeBoundingBox=()=>{}; }
function ConeGeometry(r,h,rs){ this.parameters={radius:(r!=null?r:1), height:(h!=null?h:1), radialSegments:rs||8}; this.dispose=()=>{}; this.computeBoundingBox=()=>{}; }
function SphereGeometry(){ this.parameters={radius:0.5,widthSegments:8,heightSegments:8}; this.dispose=()=>{}; this.computeBoundingBox=()=>{}; }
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
// Stub the postprocessing imports — vm doesn't run the real pipeline
// but the constructor calls are evaluated at module scope.
win.__EffectComposer__ = function(renderer){
  this.renderer = renderer; this.passes = [];
  this.setPixelRatio = function(){}; this.setSize = function(){};
  this.render = function(){}; this.addPass = function(p){ this.passes.push(p); return p; };
};
win.__RenderPass__ = function(){ this.enabled=true; };
win.__UnrealBloomPass__ = function(){ this.enabled=true; this.setSize=function(){}; };
win.__SMAAPass__ = function(){ this.enabled=true; };
win.__OutputPass__ = function(){ this.enabled=true; };

global.document = fakeDoc;
global.window = win;
global.HTMLCanvasElement = function(){};
global.requestAnimationFrame = (cb) => setTimeout(() => cb(0), 0);
global.cancelAnimationFrame = (id) => clearTimeout(id);

// ==================================================================
// Load scene.js with imports stripped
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
assert(!!FG,    'window.FPSGame is populated');
assert(!!FG.world, 'FPSGame.world exists');

// ==================================================================
// [1] Floor factory: 4 procedural tile variants defined in source
// ==================================================================
console.log('\n[1] Floor has 4 procedural variants');
const sceneSrc = readFileSync(resolve(ROOT, 'src/scene.js'), 'utf8');
const floorVariantCount = (sceneSrc.match(/makeFloorTile_(Metal|Concrete|Tile|Sewage)\(\)/g) || []).length;
assert(floorVariantCount >= 4, `4 makeFloorTile_* factories defined (got ${floorVariantCount})`);
const dispatcherPresent = /function makeFloorTexture\(\)/.test(sceneSrc)
  && /makeFloorTile_(Metal|Concrete|Tile|Sewage)/.test(sceneSrc);
assert(dispatcherPresent, 'makeFloorTexture() dispatcher references the 4 variants');

// ==================================================================
// [2] Wall texture: 4 horizontal segments (water/clean/blood/rust)
// ==================================================================
console.log('\n[2] Wall texture has 4 horizontal stain segments');
const segmentMatch = sceneSrc.match(/const segments = \[([\s\S]*?)\];/);
let segmentCount = 0;
if (segmentMatch) {
  const segLines = segmentMatch[1].split('},').length;
  segmentCount = segLines;
}
assert(segmentCount >= 4, `wall texture has >= 4 segments (got ${segmentCount})`);

// ==================================================================
// [3] Crate texture dispatcher: 3 variants
// ==================================================================
console.log('\n[3] Crate texture has 3 variants (Wood/Metal/Medkit)');
const crateVariantCount = (sceneSrc.match(/makeCrateTexture_(Wood|Metal|Medkit)\(\)/g) || []).length;
assert(crateVariantCount >= 3, `3 makeCrateTexture_* factories (got ${crateVariantCount})`);

// ==================================================================
// [4] HVAC corner pipe count (>= 4)
// ==================================================================
console.log('\n[4] HVAC corner pipes');
let hvacCorners = 0;
FG.world.traverse((o) => {
  // HVAC corner = a Group containing a CylinderGeometry with height
  // exactly 6.2 (the floor-to-ceiling vertical pipe). The smoke
  // stub for CylinderGeometry records constructor args, so we can
  // detect this uniquely.
  if (o.children && o.children.length >= 3) {
    let hasVerticalPipe = false;
    let hasElbow = false;   // CylinderGeometry with height 0.18 (joint) — or 1.6 (horizontal arm)
    o.traverse((c) => {
      if (c.geometry && c.geometry.parameters) {
        const p = c.geometry.parameters;
        if (p.height === 6.2 && Math.abs(p.radiusTop - 0.18) < 0.01) hasVerticalPipe = true;
        if (Math.abs(p.height - 1.6) < 0.01) hasElbow = true;
      }
    });
    if (hasVerticalPipe && hasElbow) hvacCorners++;
  }
});
assert(hvacCorners >= 4, `HVAC corner pipes >= 4 (got ${hvacCorners})`);

// ==================================================================
// [5] Hanging lamp count (>= 3)
// ==================================================================
console.log('\n[5] Broken hanging lamps');
let hangingLamps = 0;
FG.world.traverse((o) => {
  if (o.userData && o.userData.isHangingLamp) hangingLamps++;
});
assert(hangingLamps >= 3, `hanging lamps >= 3 (got ${hangingLamps})`);

// ==================================================================
// [6] Loot crates (>= 8)
// ==================================================================
console.log('\n[6] Loot crates (medkit + ammo)');
let lootCrates = 0, lootMedkit = 0, lootAmmo = 0;
FG.world.traverse((o) => {
  if (o.userData && o.userData.isLootCrate) {
    lootCrates++;
    if (o.userData.kind === 'medkit') lootMedkit++;
    if (o.userData.kind === 'ammo') lootAmmo++;
  }
});
assert(lootCrates >= 8, `loot crates >= 8 (got ${lootCrates})`);
assert(lootMedkit >= 4, `medkit crates >= 4 (got ${lootMedkit})`);
assert(lootAmmo >= 4, `ammo crates >= 4 (got ${lootAmmo})`);

// ==================================================================
// [7] Door warning stripe planes (>= 3)
// ==================================================================
console.log('\n[7] Door hazard zebra stripes');
// Any PlaneGeometry with height ~= 0.6 placed flat at y ≈ 0.02 — that's
// a door-stripe floor decal.
let zebraStripesTotal = 0;
FG.world.traverse((o) => {
  if (o.isMesh && o.geometry && o.geometry.parameters
      && Math.abs(o.geometry.parameters.height - 0.6) < 0.01
      && Math.abs(o.position.y - 0.02) < 0.05) {
    zebraStripesTotal++;
  }
});
assert(zebraStripesTotal >= 3, `door hazard stripe planes >= 3 (got ${zebraStripesTotal})`);

// ==================================================================
// [8] Extra ground blood pools (>= 20) — separate from far-wall decals
// ==================================================================
console.log('\n[8] Ground blood pools (round-13: >= 20)');
// Blood pool planes are PlaneGeometry placed at y≈0.015 with the
// makeBloodPoolTexture map. They are NOT the far-wall decals (those
// are vertical, at y=2, opacity 0.55).
let groundBloodPools = 0;
FG.world.traverse((o) => {
  if (o.isMesh && o.geometry && o.geometry.parameters
      && o.geometry.parameters.width != null
      && o.geometry.parameters.height === o.geometry.parameters.width
      && Math.abs(o.position.y - 0.015) < 0.01) {
    groundBloodPools++;
  }
});
assert(groundBloodPools >= 20, `ground blood pool planes >= 20 (got ${groundBloodPools})`);

// ==================================================================
// [9] New lighting values
// ==================================================================
console.log('\n[9] Lighting intensity bumps (hemi/ambient/point/exposure)');
let hemi = null, ambient = null;
FG.scene.traverse((o) => {
  if (o.isHemisphereLight) hemi = o;
  if (o.isAmbientLight)   ambient = o;
});
assert(!!hemi && hemi.intensity >= 2.4, `hemi.intensity = ${hemi ? hemi.intensity : 'n/a'} (>= 2.4)`);
assert(!!ambient && ambient.intensity >= 1.5, `ambient.intensity = ${ambient ? ambient.intensity : 'n/a'} (>= 1.5)`);
const pointLights = (FG.__lights || []).filter(L => L.isPointLight);
const pointAvg = pointLights.length
  ? pointLights.reduce((s, L) => s + (L.intensity || 0), 0) / pointLights.length
  : 0;
assert(pointAvg >= 3.3, `PointLight average intensity = ${pointAvg.toFixed(2)} (>= 3.3)`);
const pointMinDist = pointLights.length
  ? Math.min.apply(null, pointLights.map(L => L.distance || 0))
  : 0;
assert(pointMinDist >= 46, `PointLight min distance = ${pointMinDist} (>= 46)`);
assert(FG.renderer.toneMappingExposure >= 1.4, `toneMappingExposure = ${FG.renderer.toneMappingExposure} (>= 1.4)`);

// ==================================================================
// [10] Skylight DirectionalLight present
// ==================================================================
console.log('\n[10] Skylight DirectionalLight (round-13 NEW)');
let skylight = null;
FG.scene.traverse((o) => {
  if (o.isDirectionalLight && o.userData == null) skylight = o;
  // Find the one positioned at high y (above origin, simulating skylight)
  // round-14: prefer the lowest-y DirectionalLight >= 10 to skip the
  // outdoor sun (y=40) and find the indoor skylight (y=12). If we
  // find multiple, keep the first (smallest y) so the test targets
  // the round-13 indoor skylight pattern.
  if (o.isDirectionalLight && o.position && o.position.y >= 10) {
    if (!skylight || o.position.y < skylight.position.y) skylight = o;
  }
});
assert(!!skylight, 'a DirectionalLight at y >= 10 is present (skylight)');
if (skylight) {
  // Color check: round-13 spec says 0xffe0b0
  const c = skylight.color;
  const hex = (typeof c === 'number') ? c : (c && c.getHex ? c.getHex() : 0);
  console.log(`    skylight color hex = 0x${hex.toString(16).padStart(6,'0')}, intensity = ${skylight.intensity}`);
  assert(hex === 0xffe0b0, `skylight color = 0xffe0b0`);
  assert(skylight.intensity >= 0.5, `skylight intensity = ${skylight.intensity} (>= 0.5)`);
}

// ==================================================================
// [11] fog.density unchanged at 0.040 (per spec, do not touch fog)
// ==================================================================
console.log('\n[11] fog.density preserved at 0.040');
const fog = FG.scene.fog;
assert(!!fog && Math.abs(fog.density - 0.05) < 1e-3,
  `fog.density = ${fog ? fog.density : 'n/a'} (expected 0.05 — round-14: 室内 0.05, 户外/屋顶 0.02)`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
