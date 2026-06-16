// tests/smoke-map.mjs
// round-7 expand-map smoke test.
//
// Verifies the 100x100 world expansion in src/scene.js:
//   1. WORLD constants expose width=100, depth=100.
//   2. floor plane is large enough (>= 100x100).
//   3. ceiling plane is large enough (>= 100x100).
//   4. >= 50 cover objects (crates, barrels, low walls) under FPSGame.world.
//   5. >= 12 ceiling lamps + 6 wall fixtures in FPSGame.__lights.
//   6. >= 8 far-wall blood decal planes under FPSGame.world.
//   7. Fog density 0.04 (round-5 was 0.052, round-7 expand-map is 0.04).
//   8. The 4 main room outer walls (NW, NE, SW, SE) are all present.
//
// This file is ESM (Node 14+). We load scene.js as text and evaluate it
// inside a `vm` context with stubbed window/document/THREE — the same
// pattern tests/smoke-input.mjs uses.

import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
let pass = 0;
let fail = 0;
function assert(cond, msg) {
  if (cond) {
    pass++;
    console.log('  PASS', msg);
  } else {
    fail++;
    console.error('  FAIL', msg);
  }
}

// ------------------------------------------------------------------
// Window/document stub with controllable listeners
const listeners = {};
function makeEventTarget() {
  return {
    _listeners: {},
    addEventListener(ev, fn) { (this._listeners[ev] = this._listeners[ev] || []).push(fn); },
    removeEventListener(ev, fn) {
      const arr = this._listeners[ev] || [];
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
    },
    dispatch(ev, payload) {
      const arr = this._listeners[ev] || [];
      for (const fn of arr) {
        try { fn(payload); } catch (e) { /* swallow */ }
      }
    },
  };
}
const fakeDoc = makeEventTarget();
fakeDoc.readyState = 'complete';
fakeDoc.body = Object.assign(makeEventTarget(), {
  appendChild() {},
  removeChild() {},
});
fakeDoc.getElementById = function (id) {
  if (id === 'game-root' || id === 'fps-canvas' || id === 'fps-crosshair') {
    return Object.assign(makeEventTarget(), {
      style: {}, dataset: {}, children: [],
      appendChild(){}, removeChild(){},
      querySelector(){ return null; },
      querySelectorAll(){ return []; },
    });
  }
  return null;
};
fakeDoc.createElement = function (tag) {
  if (tag === 'canvas' || tag === 'CANVAS') {
    return {
      width: 0, height: 0, src: '',
      getContext: function () { return makeCanvasContext(); },
      style: {},
    };
  }
  return { src: '', onload: null, onerror: null, style: {}, appendChild(){}, addEventListener(){}, removeEventListener(){}, classList: { add(){}, remove(){} }, setAttribute(){}, getAttribute(){return null;}, querySelector(){ return null; }, querySelectorAll(){ return []; } };
};
function makeCanvasContext() {
  return {
    canvas: { width: 0, height: 0 },
    fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '',
    globalAlpha: 1, fillRect(){}, clearRect(){}, beginPath(){}, moveTo(){}, lineTo(){},
    stroke(){}, fill(){}, arc(){}, ellipse(){}, closePath(){}, save(){}, restore(){}, translate(){},
    rotate(){}, scale(){}, drawImage(){}, fillText(){}, strokeText(){}, strokeRect(){}, rect(){}, clip(){},
    createLinearGradient: function () { return { addColorStop(){} }; },
    createRadialGradient: function () { return { addColorStop(){} }; },
    createPattern: function () { return null; },
    measureText: function () { return { width: 10 }; },
    getImageData: function () { return { data: new Uint8Array(0) }; },
    putImageData(){}, setTransform(){}, transform(){}, resetTransform(){}, clip(){},
  };
}

// Stub PointerLockControls
const controls = {
  isLocked: false,
  moveForward() {}, moveRight() {}, lock() { this.isLocked = true; }, unlock() { this.isLocked = false; },
  addEventListener() {}, removeEventListener() {}, dispose() {},
  getObject() { return null; },
  applyRecoil() {},
};

// Stub THREE renderer
const renderer = {
  domElement: makeEventTarget(),
  setPixelRatio(){}, setSize(){}, setClearColor(){}, render(){},
  shadowMap: { enabled: false, type: 0 },
  outputColorSpace: 0,
  toneMapping: 0, toneMappingExposure: 1,
  setPixelRatio(){}, setSize(){}, render(){}, dispose(){}, domElement: makeEventTarget(),
};

// Build window
const win = makeEventTarget();
win.window = win;
win.document = fakeDoc;
win.FPSGame = {};
win.innerWidth = 800; win.innerHeight = 600;
win.devicePixelRatio = 1;
win.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
win.performance = { now: () => Date.now() };
win.setTimeout = setTimeout;
win.clearTimeout = clearTimeout;
win.setInterval = setInterval;
win.clearInterval = clearInterval;
win.addEventListener = win.addEventListener.bind(win);
win.removeEventListener = win.removeEventListener.bind(win);

vm.createContext(win);

// THREE helpers — same approach as tests/smoke-input.mjs.
const helpersSrc = `
  function Vec3(x=0,y=0,z=0){ this.x=x;this.y=y;this.z=z;this.isVector3=true; }
  Vec3.prototype.set=function(x,y,z){this.x=x;this.y=y;this.z=z;return this;};
  Vec3.prototype.copy=function(v){this.x=v.x;this.y=v.y;this.z=v.z;return this;};
  Vec3.prototype.add=function(v){this.x+=v.x;this.y+=v.y;this.z+=v.z;return this;};
  Vec3.prototype.sub=function(v){this.x-=v.x;this.y-=v.y;this.z-=v.z;return this;};
  Vec3.prototype.multiplyScalar=function(s){this.x*=s;this.y*=s;this.z*=s;return this;};
  Vec3.prototype.lengthSq=function(){return this.x*this.x+this.y*this.y+this.z*this.z;};
  Vec3.prototype.normalize=function(){const l=Math.sqrt(this.lengthSq())||1;this.x/=l;this.y/=l;this.z/=l;return this;};
  Vec3.prototype.applyQuaternion=function(){return this;};
  Vec3.prototype.applyMatrix4=function(){return this;};
  Vec3.prototype.addScaledVector=function(v,s){this.x+=v.x*s;this.y+=v.y*s;this.z+=v.z*s;return this;};
  Vec3.prototype.clone=function(){return new Vec3(this.x,this.y,this.z);};

  function Vec2(x=0,y=0){ this.x=x; this.y=y; this.isVector2=true; }
  Vec2.prototype.set=function(x,y){this.x=x;this.y=y;return this;};
  Vec2.prototype.copy=function(v){this.x=v.x;this.y=v.y;return this;};
  Vec2.prototype.clone=function(){return new Vec2(this.x,this.y);};

  function Box3(){ this.min=new Vec3(+Infinity,+Infinity,+Infinity); this.max=new Vec3(-Infinity,-Infinity,-Infinity); }
  Box3.prototype.copy=function(b){this.min.copy(b.min);this.max.copy(b.max);return this;};
  Box3.prototype.applyMatrix4=function(){return this;};
  Box3.prototype.intersectsBox=function(b){
    return (this.min.x<=b.max.x&&this.max.x>=b.min.x&&
            this.min.y<=b.max.y&&this.max.y>=b.min.y&&
            this.min.z<=b.max.z&&this.max.z>=b.min.z);
  };

  function Group(){ this.children=[]; this.position=new Vec3(); this.rotation=new Vec3(); this.scale=new Vec3(1,1,1); this.parent=null; this.userData={}; this.isGroup=true; }
  Group.prototype.add=function(c){this.children.push(c);c.parent=this;return this;};
  Group.prototype.remove=function(c){const i=this.children.indexOf(c);if(i>=0)this.children.splice(i,1);return this;};
  Group.prototype.traverse=function(fn){function recurse(n){fn(n);if(n.children)n.children.forEach(recurse);}recurse(this);};

  function Mesh(geom, mat){ this.children=[]; this.position=new Vec3(); this.rotation=new Vec3(); this.scale=new Vec3(1,1,1); this.parent=null; this.isMesh=true;
    this.geometry = geom || { boundingBox:new Box3(), computeBoundingBox(){}, parameters:{}, dispose(){} };
    this.material = mat || { color:{ setHex(){}, set(){} }, emissive:{ setHex(){}, set(){} }, dispose(){}, transparent:false, opacity:1 };
    this.userData = {};
    this.lookAt = function(){ return this; };
    this.rotateY = function(){ return this; };
    this.clone = function(){ return new Mesh(this.geometry, this.material); };
  }

  // Geometry factories that preserve their constructor args on .parameters
  // (the way real Three.js does). scene.js inspects parameters.height,
  // parameters.width, etc. to detect "this is a 6.5m tall wall".
  function makeBoxGeometry(w, h, d, ws, hs, ds) {
    return { boundingBox:new Box3(), computeBoundingBox(){},
             parameters:{ width:w, height:h, depth:d, widthSegments:ws||1, heightSegments:hs||1, depthSegments:ds||1 },
             type:'BoxGeometry',
             dispose(){} };
  }
  function makePlaneGeometry(w, h, ws, hs) {
    return { boundingBox:new Box3(), computeBoundingBox(){},
             parameters:{ width:w, height:h, widthSegments:ws||1, heightSegments:hs||1 },
             type:'PlaneGeometry',
             dispose(){} };
  }
  function makeCylinderGeometry(rTop, rBot, h, rs) {
    return { boundingBox:new Box3(), computeBoundingBox(){},
             parameters:{ radiusTop:rTop, radiusBottom:rBot, height:h, radialSegments:rs||8 },
             type:'CylinderGeometry',
             dispose(){} };
  }
  function makeSphereGeometry(r, ws, hs) {
    return { boundingBox:new Box3(), computeBoundingBox(){},
             parameters:{ radius:r, widthSegments:ws||8, heightSegments:hs||8 },
             type:'SphereGeometry',
             dispose(){} };
  }
  Mesh.prototype.add=Group.prototype.add;
  Mesh.prototype.remove=Group.prototype.remove;

  function PerspectiveCamera(){
    this.children=[]; this.parent=null;
    this.position=new Vec3(0,1.7,0);
    this.rotation=new Vec3();
    this.quaternion=new Quaternion();
    this.fov=70; this.near=0.05; this.far=200; this.aspect=1;
    this.getWorldDirection=function(v){v.set(0,0,-1);return v;};
    this.getWorldPosition=function(v){v.set(0,1.7,0);return v;};
    this.localToWorld=function(v){return v;};
    this.lookAt=function(){return this;};
    this.updateProjectionMatrix=function(){};
  }
  PerspectiveCamera.prototype.add=Group.prototype.add;
  PerspectiveCamera.prototype.remove=Group.prototype.remove;

  function Scene(){ this.children=[]; this.isScene=true; }
  Scene.prototype.add=Group.prototype.add;
  Scene.prototype.remove=Group.prototype.remove;
  Scene.prototype.traverse=Group.prototype.traverse;

  function Quaternion(){ this.x=0;this.y=0;this.z=0;this.w=1; }
  Quaternion.prototype.setFromEuler=function(){return this;};
  Quaternion.prototype.set=function(){return this;};
  Quaternion.prototype.applyQuaternion=function(){return this;};

  function Euler(){ this.x=0;this.y=0;this.z=0; this.order='XYZ'; }
  Euler.prototype.set=function(){return this;};

  function Line(){ Group.call(this); }
  Line.prototype=Object.create(Group.prototype);
  Line.prototype.constructor=Line;

  function Sprite(){
    Group.call(this);
    this.material={ color:0, opacity:1, transparent:true, dispose(){} };
    this.scale=new Vec3(1,1,1);
  }
  Sprite.prototype=Object.create(Group.prototype);
  Sprite.prototype.constructor=Sprite;

  function PointLight(){ Group.call(this); this.intensity=1; this.isPointLight=true; this.shadow={mapSize:{set(){}}, bias:0, radius:0}; }
  PointLight.prototype=Object.create(Group.prototype);
  PointLight.prototype.constructor=PointLight;

  function SpotLight(c, i, d, a, p, decay){ Group.call(this); this.intensity=1; this.isSpotLight=true; this.target={position:new Vec3()}; this.shadow={mapSize:{set(){}}, bias:0, radius:0}; }
  SpotLight.prototype=Object.create(Group.prototype);
  SpotLight.prototype.constructor=SpotLight;

  function Raycaster(){ this.far=100; this.near=0; }
  Raycaster.prototype.set=function(){return this;};
  Raycaster.prototype.intersectObjects=function(){return [];};

  function HemisphereLight(){ Group.call(this); this.intensity=1; }
  HemisphereLight.prototype=Object.create(Group.prototype);
  HemisphereLight.prototype.constructor=HemisphereLight;

  function DirectionalLight(){ Group.call(this); this.intensity=1; this.target={position:new Vec3()}; }
  DirectionalLight.prototype=Object.create(Group.prototype);
  DirectionalLight.prototype.constructor=DirectionalLight;

  function AmbientLight(){ Group.call(this); this.intensity=1; }
  AmbientLight.prototype=Object.create(Group.prototype);
  AmbientLight.prototype.constructor=AmbientLight;

  function Fog(){ this.color={}; this.near=1; this.far=1000; }
  function FogExp2(c, d){ this.color=c; this.density=d; }

  function WebGLRenderer(opts) {
    this.domElement = {
      addEventListener:function(){}, removeEventListener:function(){},
      width:0, height:0, style:{}, parentNode:null,
    };
    this.shadowMap = { enabled: false, type: 0 };
    this.outputColorSpace = 0;
    this.toneMapping = 0;
    this.toneMappingExposure = 1;
  }
  WebGLRenderer.prototype.setPixelRatio = function(){};
  WebGLRenderer.prototype.setSize = function(){};
  WebGLRenderer.prototype.setClearColor = function(){};
  WebGLRenderer.prototype.render = function(){};
  WebGLRenderer.prototype.dispose = function(){};

  function Clock() { this._t = 0; }
  Clock.prototype.getDelta = function() { return 0.016; };

  // THREE.Color - needs to be a real class so new THREE.Color(...) works.
  function Color(c) {
    this.r = ((c >> 16) & 0xff) / 255;
    this.g = ((c >>  8) & 0xff) / 255;
    this.b = ( c        & 0xff) / 255;
  }
  Color.prototype.setHex = function(c) {
    this.r = ((c >> 16) & 0xff) / 255;
    this.g = ((c >>  8) & 0xff) / 255;
    this.b = ( c        & 0xff) / 255;
    return this;
  };
  Color.prototype.set = function() { return this; };

  var THREE = {
    Vector3: Vec3, Vector2: Vec2, Box3, Group: function(){return new Group();},
    Mesh: function(g, m){ return new Mesh(g, m); },
    PerspectiveCamera: function(){return new PerspectiveCamera();},
    Scene: function(){return new Scene();},
    Quaternion: function(){return new Quaternion();},
    Euler: function(){return new Euler();},
    Line: function(){return new Line();},
    Sprite: function(){return new Sprite();},
    PointLight: function(){return new PointLight();},
    SpotLight: function(c, i, d, a, p, decay){ return new SpotLight(c, i, d, a, p, decay); },
    Raycaster: function(){return new Raycaster();},
    HemisphereLight: function(){return new HemisphereLight();},
    DirectionalLight: function(){return new DirectionalLight();},
    AmbientLight: function(){return new AmbientLight();},
    Fog, FogExp2, Color, WebGLRenderer, Clock,
    MeshStandardMaterial: function(opts){return Object.assign({color:0, dispose(){}, clone(){return this;}}, opts||{});},
    MeshBasicMaterial:    function(opts){return Object.assign({color:0, dispose(){}, clone(){return this;}, transparent:false, opacity:1, depthWrite:true}, opts||{});},
    LineBasicMaterial:    function(){return {color:0, dispose(){}};},
    SpriteMaterial:       function(){return {color:0, opacity:1, transparent:false, dispose(){}};},
    CylinderGeometry: function(rT, rB, h, rs){return makeCylinderGeometry(rT, rB, h, rs);},
    ConeGeometry: function(r, h, rs){return { boundingBox:new Box3(), computeBoundingBox(){}, parameters:{ radius:r, height:h, radialSegments:rs||8 }, type:'ConeGeometry', dispose(){} }; },
    BoxGeometry:    function(w, h, d, ws, hs, ds){return makeBoxGeometry(w, h, d, ws, hs, ds);},
    PlaneGeometry:  function(w, h, ws, hs){return makePlaneGeometry(w, h, ws, hs);},
    SphereGeometry: function(r, ws, hs){return makeSphereGeometry(r, ws, hs);},
    BufferGeometry: function(){return {boundingBox:new Box3(), computeBoundingBox(){}, setFromPoints(){return this;}, setAttribute(){return this;}};},
    Matrix4: function(){return {elements:[1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]};},
    CanvasTexture: function(){return {repeat:{set(){}}, wrapS:0, wrapT:0, colorSpace:0, anisotropy:0};},
    HemisphereLight: function(){return new HemisphereLight();},
    DirectionalLight: function(){return new DirectionalLight();},
    AmbientLight: function(){return new AmbientLight();},
    SRGBColorSpace: 0,
    RepeatWrapping: 0,
    PCFSoftShadowMap: 0,
    ACESFilmicToneMapping: 0,
  };
`;
vm.runInContext(helpersSrc, win, { filename: '__helpers.js' });
win.__THREE__ = win.THREE;

// PointerLockControls addon — we stub it as a no-op class so the import
// at the top of scene.js doesn't blow up. Use `var` (not `class`) so we
// can hoist it onto `__PointerLockControls__` for the import-strip
// substitution.
const controlsStubSrc = `
  function PointerLockControls(camera, domElement) {
    this.camera = camera; this.domElement = domElement;
    this.isLocked = false;
  }
  PointerLockControls.prototype.getObject = function() { return this.camera; };
  PointerLockControls.prototype.moveForward = function() {};
  PointerLockControls.prototype.moveRight = function() {};
  PointerLockControls.prototype.lock = function() { this.isLocked = true; };
  PointerLockControls.prototype.unlock = function() { this.isLocked = false; };
  PointerLockControls.prototype.addEventListener = function() {};
  PointerLockControls.prototype.removeEventListener = function() {};
  PointerLockControls.prototype.dispose = function() {};
  PointerLockControls.prototype.applyRecoil = function() {};
`;
vm.runInContext(controlsStubSrc, win, { filename: 'controls.js' });

// Initial namespace population. Note: do NOT override document.getElementById
// here — the stub set up above (returning a richer object for 'game-root')
// is what scene.js needs (querySelectorAll, appendChild, etc).
vm.runInContext(`
  FPSGame.scene = null;
  FPSGame.camera = null;
  FPSGame.controls = null;
  FPSGame.renderer = null;
  FPSGame.keys = Object.create(null);
`, win, { filename: '__init.js' });

// Load scene.js — strip ESM imports + exports, replace with vm context globals.
let src = readFileSync(resolve(ROOT, 'src/scene.js'), 'utf8');
src = src.replace(
  /^\s*import\s*\*\s*as\s+THREE\s+from\s+['"]three['"]\s*;?/m,
  'var THREE = __THREE__;'
);
src = src.replace(
  /^\s*import\s*\{\s*PointerLockControls\s*\}\s*from\s+['"]three\/addons\/controls\/PointerLockControls\.js['"]\s*;?/m,
  'var PointerLockControls = __PointerLockControls__;'
);
// round-13: strip the new postprocessing imports (smoke-map only checks
// the world geometry/lighting layout, not the render pipeline).
src = src.replace(
  /^\s*import\s*\{\s*EffectComposer\s*\}\s*from\s*['"]three\/addons\/postprocessing\/EffectComposer\.js['"]\s*;?/m,
  'var EffectComposer = function(){this.passes=[];this.setPixelRatio=function(){};this.setSize=function(){};this.render=function(){};this.addPass=function(p){this.passes.push(p);return p;};};'
);
src = src.replace(
  /^\s*import\s*\{\s*RenderPass\s*\}\s*from\s*['"]three\/addons\/postprocessing\/RenderPass\.js['"]\s*;?/m,
  'var RenderPass = function(){this.enabled=true;};'
);
src = src.replace(
  /^\s*import\s*\{\s*UnrealBloomPass\s*\}\s*from\s*['"]three\/addons\/postprocessing\/UnrealBloomPass\.js['"]\s*;?/m,
  'var UnrealBloomPass = function(){this.enabled=true;this.setSize=function(){};};'
);
src = src.replace(
  /^\s*import\s*\{\s*SMAAPass\s*\}\s*from\s*['"]three\/addons\/postprocessing\/SMAAPass\.js['"]\s*;?/m,
  'var SMAAPass = function(){this.enabled=true;};'
);
src = src.replace(
  /^\s*import\s*\{\s*OutputPass\s*\}\s*from\s*['"]three\/addons\/postprocessing\/OutputPass\.js['"]\s*;?/m,
  'var OutputPass = function(){this.enabled=true;};'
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
vm.runInContext('var __PointerLockControls__ = PointerLockControls;', win, { filename: '__p.js' });
vm.runInContext('var __PointerLockControls__ = PointerLockControls;', win, { filename: '__p.js' });
vm.runInContext(src, win, { filename: 'src/scene.js' });

// scene.js auto-boots on DOMContentLoaded; in our vm, document.readyState
// is 'complete', so the auto-boot runs synchronously. Give the rAF a tick
// to be safe.
await new Promise((resolve) => setTimeout(resolve, 20));

const ns = win.FPSGame;
const w = ns.world;
const lights = ns.__lights;
const wallFixtures = ns.__wallFixtures;

// ==================================================================
// 1. WORLD constant
// ==================================================================
console.log('\n[1] WORLD constant is 100x100');
assert(ns.constants && ns.constants.WORLD, 'FPSGame.constants.WORLD is exposed');
assert(ns.constants.WORLD.width === 100, `WORLD.width = ${ns.constants.WORLD.width} (expected 100)`);
assert(ns.constants.WORLD.depth === 100, `WORLD.depth = ${ns.constants.WORLD.depth} (expected 100)`);
assert(ns.constants.WORLD.height === 6.5, `WORLD.height = ${ns.constants.WORLD.height} (expected 6.5)`);

// ==================================================================
// 2. Floor + ceiling plane size
// ==================================================================
console.log('\n[2] Floor and ceiling are >= 100x100');
let floorPlane = null;
let ceilingPlane = null;
w.traverse((o) => {
  if (!o.geometry || !o.geometry.parameters) return;
  const p = o.geometry.parameters;
  // PlaneGeometry parameters record width/height
  if (p.width != null && p.height != null && p.width >= 100 && p.height >= 100) {
    // The floor is at y=0 (huge plane, no Y translation). The ceiling is at
    // y=6.5 (H) and was rotated PI/2 on X.
    if (o.position && Math.abs(o.position.y - 0) < 0.01) floorPlane = o;
    else if (o.position && Math.abs(o.position.y - 6.5) < 0.01) ceilingPlane = o;
  }
});
assert(floorPlane, 'floor plane (>=100x100) found');
assert(ceilingPlane, 'ceiling plane (>=100x100) found');

// ==================================================================
// 3. Cover count: >= 50 crates/barrels/low walls
// ==================================================================
console.log('\n[3] Cover count >= 50');
let coverCount = 0;
let crateCount = 0;
let barrelCount = 0;
let lowWallCount = 0;
w.traverse((o) => {
  if (!o.isMesh) return;
  // The crate/barrel factories all use BoxGeometry (single-crate) or
  // CylinderGeometry (barrel body). Low walls are BoxGeometry too. The
  // distinguishing feature is the texture name (CanvasTexture material)
  // or the dimension. We just count meshes that are NOT the floor, NOT
  // the ceiling, NOT the lights, and that have a non-trivial bounding
  // box (so we don't count decal planes which have w<1 sometimes, etc.)
  // In practice every "cover" we add is a 3D mesh with a material.
  // Simpler heuristic: count all child meshes under the world group
  // that aren't planes (decal planes have rotation.y non-zero on a
  // vertical wall — they're tagged separately below).
  // We use a tag set by the cover factories: material.map with one of
  // the cover textures. Without inspecting materials, we just count
  // all meshes except floor/ceiling/breach fragments, and treat anything
  // with a height > 0.05 and < 2.5 and y < 1.5 as "cover".
  // (Blood decal planes are flagged by their `material.opacity === 0.55`
  // in scene.js — we count them separately below.)
  if (o === floorPlane || o === ceilingPlane) return;
  // Skip blood decal planes: their material.opacity is 0.55 and they're
  // not isMesh in the normal sense — actually they ARE meshes, so
  // distinguish by the material being a MeshBasicMaterial with depthWrite=false.
  // We just count all meshes and subtract decal count.
  if (!o.position) return;
  // Skip walls (large, height ~= 6.5): they have parameters.height near 6.5
  if (o.geometry && o.geometry.parameters && o.geometry.parameters.height != null) {
    if (o.geometry.parameters.height >= 5) return; // tall wall
  }
  coverCount++;
  // Classify by geometry type
  if (o.geometry && o.geometry.type) {
    const t = o.geometry.type;
    if (t === 'BoxGeometry') {
      // Could be a crate or a low wall. Distinguish by height.
      const params = o.geometry.parameters;
      if (params && params.height != null && params.width != null) {
        // crates are roughly cubic (w ≈ h ≈ d in [0.4, 1.4])
        const w = params.width, h = params.height, d = params.depth;
        if (Math.abs(w - h) < 0.1 && Math.abs(h - d) < 0.1 && h < 1.5) crateCount++;
        else if (h < 2.5 && (w > 1.5 || d > 1.5)) lowWallCount++;
      }
    } else if (t === 'CylinderGeometry') {
      barrelCount++;
    }
  }
});
console.log(`    coverCount = ${coverCount} (crates: ${crateCount}, barrels: ${barrelCount}, lowWalls: ${lowWallCount})`);
assert(coverCount >= 50, `total cover objects >= 50 (got ${coverCount})`);

// ==================================================================
// 4. Lights: >= 12 ceiling lamps + 6 wall fixtures
// ==================================================================
console.log('\n[4] Lights >= 12 ceiling + 6 wall');
assert(Array.isArray(lights), 'FPSGame.__lights is an array');
const ceilingLights = lights.filter(L => L.userData && L.userData.baseIntensity != null || L.isPointLight !== false);
const pointLights = lights.filter(L => L.isPointLight !== undefined || true);
// Simpler: just count by the userData tag. scene.js populates
// userData.baseIntensity only on the lamp PointLights.
const tagged = lights.filter(L => L.userData && (L.userData.baseIntensity != null || L.userData.broken != null || L.userData.outageT != null));
const spotLights = lights.filter(L => L.isSpotLight);
assert(tagged.length >= 12, `tagged ceiling lamp lights >= 12 (got ${tagged.length})`);
assert(spotLights.length >= 6, `wall-mounted SpotLight fixtures >= 6 (got ${spotLights.length})`);
assert(wallFixtures && wallFixtures.length >= 6, `wallFixtures (tracked for rotation) >= 6 (got ${wallFixtures ? wallFixtures.length : 0})`);

// ==================================================================
// 5. Blood decals: >= 8
// ==================================================================
console.log('\n[5] Far-wall blood decals >= 8');
let decalCount = 0;
w.traverse((o) => {
  if (!o.isMesh) return;
  if (o.material && o.material.opacity === 0.55 && o.material.transparent === true) {
    decalCount++;
  }
});
assert(decalCount >= 8, `blood decal planes >= 8 (got ${decalCount})`);

// ==================================================================
// 6. Fog density
// ==================================================================
console.log('\n[6] Fog density tuned for ~25m visibility');
const fog = ns.scene.fog;
assert(fog != null, 'scene.fog is set');
assert(fog.density === 0.05, `fog.density = ${fog.density} (expected 0.05 — round-14: 室内 0.05, 户外/屋顶 0.02)`);

// ==================================================================
// 7. Outer walls (round-7 100x100): all 4 cardinal walls present
// ==================================================================
console.log('\n[7] Outer walls are full 100m');
let northWall = null, southWall = null, eastWall = null, westWall = null;
let bigWalls = [];
w.traverse((o) => {
  if (!o.isMesh || !o.geometry || !o.geometry.parameters) return;
  const p = o.geometry.parameters;
  if (p.height === 6.5) {
    bigWalls.push({ pos: o.position, w: p.width, h: p.height, d: p.depth });
  }
  // South wall: solid BoxGeometry 100x6.5x0.4 at z=+50
  if (Math.abs(p.height - 6.5) < 0.01 && Math.abs(p.depth - 0.4) < 0.01 && p.width >= 99 && p.width <= 101) {
    if (o.position && o.position.z !== undefined) {
      if (o.position.z <= -49) northWall = o;   // north wall (with door) — also seen as a single 100x6.5x0.4 mesh
      else if (o.position.z >= 49) southWall = o;
    }
  }
  // East/west walls: in scene.js they're created with BoxGeometry(D, H, 0.4),
// so width=100, height=6.5, depth=0.4 (same shape as south wall); the
// 90° rotation is applied as a Mesh transform. Distinguish by position:
  if (Math.abs(p.height - 6.5) < 0.01 && Math.abs(p.depth - 0.4) < 0.01 && p.width >= 99 && p.width <= 101) {
    if (o.position && o.position.x !== undefined) {
      if (o.position.x >= 49) eastWall = o;
      else if (o.position.x <= -49) westWall = o;
    }
  }
});
// The north wall has a door hole, so it is built as a Group of 4 sub-meshes
// (top/left/right/bottom) whose PARENT is positioned at z=-50. Find a
// Group with that position and a wide child mesh.
if (!northWall) {
  w.traverse((o) => {
    if (northWall) return;
    if (o.isGroup && o.position && o.position.z <= -49) {
      // Confirm: at least one child mesh has a 100-wide BoxGeometry.
      for (const child of (o.children || [])) {
        if (child.isMesh && child.geometry && child.geometry.parameters) {
          const p = child.geometry.parameters;
          if (p.width >= 99 && p.width <= 101) {
            northWall = o;
            return;
          }
        }
      }
    }
  });
}
if (bigWalls.length) {
  console.log(`    sample of big walls (first 5):`);
  bigWalls.slice(0, 5).forEach((b, i) => {
    console.log(`      [${i}] pos=(${b.pos.x.toFixed(1)}, ${b.pos.y.toFixed(1)}, ${b.pos.z.toFixed(1)}) size=${b.w}x${b.h}x${b.d}`);
  });
}
assert(northWall, 'north outer wall at z=-50 (or door-frame mesh)');
assert(southWall, 'south outer wall at z=+50');
assert(eastWall,  'east outer wall at x=+50');
assert(westWall,  'west outer wall at x=-50');

// ==================================================================
// 8. Room presence: main + east + west + north (sanity check on layout)
// ==================================================================
console.log('\n[8] Room layout (4 rooms present)');
let roomCount = 0;
const foundRooms = new Set();
w.traverse((o) => {
  if (!o.isMesh || !o.geometry || !o.geometry.parameters) return;
  const p = o.geometry.parameters;
  // Mid-wall fragments have height = 6.5 and width or depth matching one of
  // 12, 13, 30 (the half-segment widths). Each main building wall contributes
  // 2 such segments (with a door gap), each wing contributes 2-3. We don't
  // count segments directly — just verify there are at least 8 mid-wall
  // segments (== room dividers are present).
  if (p.height === 6.5 && (p.width === 0.3 || p.depth === 0.3)) roomCount++;
});
assert(roomCount >= 8, `mid-wall room-divider segments >= 8 (got ${roomCount})`);

// ==================================================================
// Summary
console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) {
  console.error('SMOKE-MAP FAIL');
  process.exit(1);
} else {
  console.log('SMOKE-MAP OK: 100x100 map has correct dimensions, cover, lights, decals, fog, and room layout');
  // scene.js auto-boots the rAF loop, which keeps the Node process alive
  // forever. Force-exit now that the assertions are done.
  process.exit(0);
}
