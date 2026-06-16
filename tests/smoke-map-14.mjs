// tests/smoke-map-14.mjs
// round-14 plan-2 (dev-multi-floor) smoke test.
//
// Verifies the round-14 map additions on top of smoke-map.mjs:
//   A. 3-floor building    (2F + 3F slabs + windows + equipment + railing)
//   B. Stair shafts         (2 stairs × 12 AABB steps + 12 slopes + 4 handrails per side)
//   C. Outdoor area         (parking + grass + lamps + barrels + trees + warehouse + helipad + tunnel + walls)
//   D. Explodable barrels   (userData.isExplodableBarrel, onDamage, HP)
//   E. Minimap              (canvas, setMinimap/tickMinimap exports, mapData)
//
// We piggy-back on the smoke-map.mjs harness (window/document/THREE stubs)
// so all the same boilerplate is reused.  We also assert the existing
// smoke-map assertions still pass (no regression on WORLD width=100 etc).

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

// ---- harness identical to tests/smoke-map.mjs ----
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
      for (const fn of arr) { try { fn(payload); } catch (e) {} }
    },
  };
}
const fakeDoc = makeEventTarget();
fakeDoc.readyState = 'complete';
fakeDoc.body = Object.assign(makeEventTarget(), {
  appendChild() {}, removeChild() {},
});
fakeDoc.getElementById = function (id) {
  if (id === 'game-root' || id === 'fps-canvas' || id === 'fps-crosshair' ||
      id === 'fps-minimap' || id === 'fps-hud' || id === 'fps-pickup-hint') {
    return Object.assign(makeEventTarget(), {
      style: {}, dataset: {}, children: [],
      appendChild(){}, removeChild(){},
      querySelector(){ return null; },
      querySelectorAll(){ return []; },
      width: 200, height: 200,
      getContext: function () { return makeCanvasContext(); },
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
    stroke(){}, fill(){}, arc(){}, closePath(){}, save(){}, restore(){}, translate(){},
    rotate(){}, scale(){}, drawImage(){}, fillText(){}, strokeText(){}, strokeRect(){},
    rect(){}, ellipse(){}, quadraticCurveTo(){}, bezierCurveTo(){},
    createLinearGradient: function () { return { addColorStop(){} }; },
    createRadialGradient: function () { return { addColorStop(){} }; },
    createPattern: function () { return null; },
    measureText: function () { return { width: 10 }; },
    getImageData: function () { return { data: new Uint8Array(0) }; },
    putImageData(){}, setTransform(){}, transform(){}, resetTransform(){}, clip(){},
  };
}
const controls = {
  isLocked: false,
  moveForward() {}, moveRight() {}, lock() { this.isLocked = true; }, unlock() { this.isLocked = false; },
  addEventListener() {}, removeEventListener() {}, dispose() {},
  getObject() { return null; },
  applyRecoil() {},
};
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
  function Mesh(geom, mat){ this.children=[]; this.position=new Vec3(); this.rotation=new Vec3(); this.scale=new Vec3(1,1,1); this.parent=null; this.isMesh=true; this.userData={};
    this.lookAt=function(){return this;};
    this.clone=function(){return new Mesh(this.geometry, this.material);};
    this.geometry = geom || { boundingBox:new Box3(), computeBoundingBox(){}, parameters:{}, dispose(){} };
    this.material = mat || { color:{ setHex(){}, set(){} }, emissive:{ setHex(){}, set(){} }, dispose(){}, transparent:false, opacity:1 };
  }
  function makeBoxGeometry(w, h, d, ws, hs, ds) {
    return { boundingBox:new Box3(), computeBoundingBox(){},
             parameters:{ width:w, height:h, depth:d, widthSegments:ws||1, heightSegments:hs||1, depthSegments:ds||1 },
             type:'BoxGeometry', dispose(){} };
  }
  function makePlaneGeometry(w, h, ws, hs) {
    return { boundingBox:new Box3(), computeBoundingBox(){},
             parameters:{ width:w, height: h, widthSegments:ws||1, heightSegments:hs||1 },
             type:'PlaneGeometry', dispose(){} };
  }
  function makeCylinderGeometry(rTop, rBot, h, rs) {
    return { boundingBox:new Box3(), computeBoundingBox(){},
             parameters:{ radiusTop:rTop, radiusBottom:rBot, height:h, radialSegments:rs||8 },
             type:'CylinderGeometry', dispose(){} };
  }
  function makeSphereGeometry(r, ws, hs) {
    return { boundingBox:new Box3(), computeBoundingBox(){},
             parameters:{ radius:r, widthSegments:ws||8, heightSegments:hs||8 },
             type:'SphereGeometry', dispose(){} };
  }
  function makeCircleGeometry(r, segs, ths) {
    return { boundingBox:new Box3(), computeBoundingBox(){},
             parameters:{ radius:r, segments:segs||8, thetaStart:0, thetaLength:Math.PI*2 },
             type:'CircleGeometry', dispose(){} };
  }
  function makeTorusGeometry(r, t, rs, ts) {
    return { boundingBox:new Box3(), computeBoundingBox(){},
             parameters:{ radius:r, tube:t, radialSegments:rs||8, tubularSegments:ts||24 },
             type:'TorusGeometry', dispose(){} };
  }
  function makeConeGeometry(r, h, rs) {
    return { boundingBox:new Box3(), computeBoundingBox(){},
             parameters:{ radius:r, height:h, radialSegments:rs||8 },
             type:'ConeGeometry', dispose(){} };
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
  function DirectionalLight(){ Group.call(this); this.intensity=1; this.target={position:new Vec3()}; this.shadow={mapSize:{set(){}}, bias:0, radius:0, camera:{}}; }
  DirectionalLight.prototype=Object.create(Group.prototype);
  DirectionalLight.prototype.constructor=DirectionalLight;
  function AmbientLight(){ Group.call(this); this.intensity=1; }
  AmbientLight.prototype=Object.create(Group.prototype);
  AmbientLight.prototype.constructor=AmbientLight;
  function Fog(){ this.color={}; this.near=1; this.far=1000; }
  function FogExp2(c, d){ this.color=c; this.density=d; }
  function WebGLRenderer(opts) {
    this.domElement = { addEventListener:function(){}, removeEventListener:function(){}, width:0, height:0, style:{}, parentNode:null };
    this.shadowMap = { enabled: false, type: 0 };
    this.outputColorSpace = 0;
    this.toneMapping = 0;
    this.toneMappingExposure = 1;
  }
  WebGLRenderer.prototype.setPixelRatio=function(){};
  WebGLRenderer.prototype.setSize=function(){};
  WebGLRenderer.prototype.setClearColor=function(){};
  WebGLRenderer.prototype.render=function(){};
  WebGLRenderer.prototype.dispose=function(){};
  function Clock(){ this._t=0; }
  Clock.prototype.getDelta=function(){ return 0.016; };
  function Color(c){ this.r=((c>>16)&0xff)/255; this.g=((c>>8)&0xff)/255; this.b=(c&0xff)/255; }
  Color.prototype.setHex=function(c){ this.r=((c>>16)&0xff)/255; this.g=((c>>8)&0xff)/255; this.b=(c&0xff)/255; return this; };
  Color.prototype.set=function(){ return this; };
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
    MeshStandardMaterial: function(opts){return Object.assign({color:0, dispose(){}, clone(){return this;}, transparent:false, opacity:1, emissive:{setHex(){},set(){}}, emissiveIntensity:0}, opts||{});},
    MeshBasicMaterial:    function(opts){return Object.assign({color:0, dispose(){}, clone(){return this;}, transparent:false, opacity:1, depthWrite:true, side:0}, opts||{});},
    LineBasicMaterial:    function(){return {color:0, dispose(){}};},
    SpriteMaterial:       function(){return {color:0, opacity:1, transparent:false, dispose(){}};},
    CylinderGeometry: function(rT, rB, h, rs){return makeCylinderGeometry(rT, rB, h, rs);},
    BoxGeometry:    function(w, h, d, ws, hs, ds){return makeBoxGeometry(w, h, d, ws, hs, ds);},
    PlaneGeometry:  function(w, h, ws, hs){return makePlaneGeometry(w, h, ws, hs);},
    SphereGeometry: function(r, ws, hs){return makeSphereGeometry(r, ws, hs);},
    CircleGeometry: function(r, segs){return makeCircleGeometry(r, segs);},
    TorusGeometry:  function(r, t, rs, ts){return makeTorusGeometry(r, t, rs, ts);},
    ConeGeometry:   function(r, h, rs){return makeConeGeometry(r, h, rs);},
    BufferGeometry: function(){return {boundingBox:new Box3(), computeBoundingBox(){}, setFromPoints(){return this;}, setAttribute(){return this;}};},
    Matrix4: function(){return {elements:[1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]};},
    CanvasTexture: function(){return {repeat:{set(){}}, wrapS:0, wrapT:0, colorSpace:0, anisotropy:0};},
    SRGBColorSpace: 0,
    RepeatWrapping: 0,
    ClampToEdgeWrapping: 0,
    PCFSoftShadowMap: 0,
    ACESFilmicToneMapping: 0,
    DoubleSide: 0,
  };
`;
vm.runInContext(helpersSrc, win, { filename: '__helpers.js' });
win.__THREE__ = win.THREE;

const controlsStubSrc = `
  function PointerLockControls(camera, domElement) {
    this.camera = camera; this.domElement = domElement; this.isLocked = false;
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
vm.runInContext(`
  FPSGame.scene = null;
  FPSGame.camera = null;
  FPSGame.controls = null;
  FPSGame.renderer = null;
  FPSGame.keys = Object.create(null);
  // round-14 plan-2 stub: provide a minimal player so tickMinimap has
  // something to read. (tickMinimap reads FG.player.position.)
  FPSGame.player = { position: { x: 0, y: 1.7, z: 0 }, hp: 100, maxHp: 100, alive: true };
`, win, { filename: '__init.js' });

let src = readFileSync(resolve(ROOT, 'src/scene.js'), 'utf8');
src = src.replace(
  /^\s*import\s*\*\s*as\s+THREE\s+from\s+['"]three['"]\s*;?/m,
  'var THREE = __THREE__;'
);
src = src.replace(
  /^\s*import\s*\{\s*PointerLockControls\s*\}\s*from\s+['"]three\/addons\/controls\/PointerLockControls\.js['"]\s*;?/m,
  'var PointerLockControls = __PointerLockControls__;'
);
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
  /^\s*import\s*\{\s*createVignettePass,\s*createLowHPOverlayPass,\s*lowHPFactor\s*\}\s*from\s*['"]\.\/effects\/post-fx\.js['"]\s*;?/m,
  'var createVignettePass = function(){ return { enabled:true, render:function(){}, uniforms:{} }; }; var createLowHPOverlayPass = function(){ return { enabled:true, render:function(){}, uniforms:{uLowHP:{value:0},uTime:{value:0}}, setLowHP:function(){}, tickTime:function(){} }; }; var lowHPFactor = function(){ return 0; };'
);
src = src.replace(
  /^\s*import\s*\{\s*createVignettePass,\s*createLowHPOverlayPass,\s*createColorGradePass,\s*lowHPFactor\s*\}\s*from\s*['"]\.\/effects\/post-fx\.js['"]\s*;?/m,
  'var createVignettePass = function(){ return { enabled:true, render:function(){}, uniforms:{} }; }; var createLowHPOverlayPass = function(){ return { enabled:true, render:function(){}, uniforms:{uLowHP:{value:0},uTime:{value:0}}, setLowHP:function(){}, tickTime:function(){} }; }; var createColorGradePass = function(){ return { enabled:true, render:function(){}, uniforms:{} }; }; var lowHPFactor = function(){ return 0; };'
);
src = src.replace(
  /^\s*export\s*\{\s*start\s*\}\s*;?/m,
  '/* export stripped for vm */'
);
vm.runInContext('var __PointerLockControls__ = PointerLockControls;', win, { filename: '__p.js' });
vm.runInContext(src, win, { filename: 'src/scene.js' });

await new Promise((resolve) => setTimeout(resolve, 20));

const ns = win.FPSGame;
const w = ns.world;

// ====================================================================
//  A. 3-floor building
// ====================================================================
console.log('\n[A] 3-floor building');
// 2F slab (y ~= 4) + 2F ceiling (y ~= 8) + 3F roof (y ~= 12)
let f2 = 0, f2Ceil = 0, f3 = 0, railingPosts = 0, windows = 0;
w.traverse((o) => {
  if (!o.isMesh || !o.geometry || !o.geometry.parameters) return;
  const p = o.geometry.parameters;
  // 30x30 wide, 0.3 high slab
  if (p.width === 30 && p.height === 0.3 && p.depth === 30) {
    const y = o.position && o.position.y;
    if (Math.abs(y - 3.85) < 0.3) f2++;
    if (Math.abs(y - 7.85) < 0.3) f2Ceil++;
    if (Math.abs(y - 11.85) < 0.3) f3++;
  }
  // 1m x 1m x 1m equipment boxes (3F equipment at corners)
  if (p.width === 1.0 && p.height === 1.0 && p.depth === 1.0 &&
      o.position && o.position.y >= 9.5 && o.position.y <= 10.5) {
    railingPosts++;  // reuse counter — equipment
  }
  // 0.06m thin rails (perimeter railing)
  if (p.height === 0.5 && (p.width === 0.06 || p.depth === 0.06) &&
      o.position && o.position.y >= 12.4 && o.position.y <= 12.9) {
    railingPosts++;
  }
  // Window glass planes (1.0m tall)
  if (p.height === 1.0 && (p.width === 3.0 || p.depth === 3.0) &&
      o.position && Math.abs(o.position.y - 7) < 0.1) {
    windows++;
  }
});
assert(f2 >= 1, `2F floor slab present (got ${f2})`);
assert(f2Ceil >= 1, `2F ceiling slab present (got ${f2Ceil})`);
assert(f3 >= 1, `3F roof slab present (got ${f3})`);
assert(railingPosts >= 8, `3F railing posts + equipment boxes (got ${railingPosts}, expected >= 8)`);
assert(windows >= 12, `2F windows (3 per side × 4 sides = 12, got ${windows})`);

// ====================================================================
//  B. Stair shafts
// ====================================================================
console.log('\n[B] Stair shafts (2 stairs, 12 AABB steps each + 12 slopes each)');
let stairAABBs = 0;
let stairSlopes = 0;
let handrails = 0;
let floorSigns = 0;
let stairCeilingLights = 0;
w.traverse((o) => {
  if (!o.isMesh) return;
  // BoxGeometry AABB step (1.2 wide, 0.3 high, 0.5 deep)
  if (o.geometry && o.geometry.parameters &&
      o.geometry.parameters.width === 1.2 &&
      o.geometry.parameters.height === 0.3 &&
      o.geometry.parameters.depth === 0.5) {
    stairAABBs++;
  }
  // PlaneGeometry slope (1.2 wide, 0.5 deep)
  if (o.geometry && o.geometry.parameters &&
      o.geometry.type === 'PlaneGeometry' &&
      o.geometry.parameters.width === 1.2 &&
      o.geometry.parameters.height === 0.5) {
    stairSlopes++;
  }
  // Handrail cylinder — long (length 3+ meters), thin radius 0.025
  if (o.geometry && o.geometry.type === 'CylinderGeometry' &&
      o.geometry.parameters.radiusTop === 0.025) {
    handrails++;
  }
  // Floor sign — small plane 0.4 x 0.2
  if (o.geometry && o.geometry.type === 'PlaneGeometry' &&
      o.geometry.parameters.width === 0.4 &&
      o.geometry.parameters.height === 0.2) {
    floorSigns++;
  }
  // Ceiling light strip 0.4 x 0.1
  if (o.geometry && o.geometry.type === 'PlaneGeometry' &&
      o.geometry.parameters.width === 0.4 &&
      o.geometry.parameters.height === 0.1) {
    stairCeilingLights++;
  }
});
console.log(`    stairAABBs=${stairAABBs} stairSlopes=${stairSlopes} handrails=${handrails} floorSigns=${floorSigns} ceilingLights=${stairCeilingLights}`);
assert(stairAABBs >= 24, `stair AABB steps >= 24 (2 stairs × 12, got ${stairAABBs})`);
assert(stairSlopes >= 24, `stair slope planes >= 24 (got ${stairSlopes})`);
assert(handrails >= 4, `stair handrail rails >= 4 (2 stairs × 2 sides, got ${handrails})`);
assert(floorSigns >= 6, `stair floor signs >= 6 (got ${floorSigns})`);
assert(stairCeilingLights >= 4, `stair ceiling lights >= 4 (got ${stairCeilingLights})`);

// ====================================================================
//  C. Outdoor area
// ====================================================================
console.log('\n[C] Outdoor area');
let lampCount = 0;
let treeCount = 0;
let explodableBarrels = 0;
let cars = 0;
let sandbagCount = 0;
let helipadSlabs = 0;
let helipadHCounter = 0;  // H mark = 2 verticals + 1 bar = 3
let helicopterBoxes = 0;
let warehouseShelves = 0;
let tunnelSteps = 0;
let extendedWalls = 0;
w.traverse((o) => {
  if (!o.isMesh) return;
  const p = o.geometry && o.geometry.parameters;
  if (!p) return;
  // Street lamp head — small box 0.5 x 0.18 x 0.5 with high emissive
  if (p.width === 0.5 && p.height === 0.18 && p.depth === 0.5) lampCount++;
  // Tree cone — radius 1.2 height 1.8 (foliage)
  if (o.geometry.type === 'ConeGeometry' && p.radius >= 0.6 && p.radius <= 1.5 && p.height >= 1.0 && p.height <= 2.5) {
    treeCount++;
  }
  // Explodable barrel — CylinderGeometry 0.6 / 0.6 / 1.0
  if (o.geometry.type === 'CylinderGeometry' &&
      p.radiusTop === 0.6 && p.radiusBottom === 0.6 && p.height === 1.0 &&
      o.userData && o.userData.isExplodableBarrel) {
    explodableBarrels++;
  }
  // Car body — 5 x 1.6 x 2.2
  if (p.width === 5 && p.height === 1.6 && p.depth === 2.2) cars++;
  // Sandbag — 0.6 x 0.3 x 0.4
  if (p.width === 0.6 && p.height === 0.3 && p.depth === 0.4) sandbagCount++;
  // Helipad — CylinderGeometry r=12 h=0.5
  if (o.geometry.type === 'CylinderGeometry' &&
      Math.abs(p.radiusTop - 12) < 0.1 && p.height === 0.5) {
    helipadSlabs++;
  }
  // H mark — 3 PlaneGeometry (2 verticals 0.8x6, 1 bar 2.4x0.8)
  if (o.geometry.type === 'PlaneGeometry' && p.width === 0.8 && p.height === 6.0) helipadHCounter++;
  if (o.geometry.type === 'PlaneGeometry' && p.width === 2.4 && p.height === 0.8) helipadHCounter++;
  // Helicopter fuselage — 8 x 2 x 2
  if (p.width === 8 && p.height === 2 && p.depth === 2) helicopterBoxes++;
  // Warehouse shelves — 0.8 x 2.0 x 5.0
  if (p.width === 0.8 && p.height === 2.0 && p.depth === 5.0) warehouseShelves++;
  // Tunnel steps — 4 x 0.5 x 1.0
  if (p.width === 4 && p.height === 0.5 && p.depth === 1.0) tunnelSteps++;
  // Extended perimeter walls — 110 x 6 x 0.4
  if (p.width === 110 && p.height === 6 && p.depth === 0.4) extendedWalls++;
  if (p.width === 0.4 && p.height === 6 && p.depth === 110) extendedWalls++;
});
console.log(`    lamps=${lampCount} trees=${treeCount} barrels=${explodableBarrels} cars=${cars} sandbags=${sandbagCount} helipad=${helipadSlabs} H=${helipadHCounter} heli=${helicopterBoxes} shelves=${warehouseShelves} tunnelSteps=${tunnelSteps} extWalls=${extendedWalls}`);
assert(lampCount >= 8, `street lamps >= 8 (got ${lampCount})`);
assert(treeCount >= 30, `tree cones >= 30 (got ${treeCount})`);
assert(explodableBarrels >= 20, `explodable barrels >= 20 (got ${explodableBarrels})`);
assert(cars >= 10, `parked cars >= 10 (got ${cars})`);
assert(sandbagCount >= 10, `sandbags >= 10 (got ${sandbagCount})`);
assert(helipadSlabs >= 1, `helipad slab >= 1 (got ${helipadSlabs})`);
assert(helipadHCounter >= 3, `H mark pieces >= 3 (got ${helipadHCounter})`);
assert(helicopterBoxes >= 1, `helicopter fuselage >= 1 (got ${helicopterBoxes})`);
assert(warehouseShelves >= 4, `warehouse shelves >= 4 (got ${warehouseShelves})`);
assert(tunnelSteps >= 6, `tunnel steps >= 6 (got ${tunnelSteps})`);
assert(extendedWalls >= 4, `extended perimeter walls >= 4 (got ${extendedWalls})`);

// ====================================================================
//  D. Explodable barrel contract
// ====================================================================
console.log('\n[D] Explodable barrel userData');
let barrelsWithOnDamage = 0;
let barrelHPs = [];
w.traverse((o) => {
  if (o.userData && o.userData.isExplodableBarrel && typeof o.userData.onDamage === 'function') {
    barrelsWithOnDamage++;
    const ref = o.userData.barrelRef;
    if (ref && typeof ref.hp === 'number') barrelHPs.push(ref.hp);
  }
});
assert(barrelsWithOnDamage >= 20, `barrels with onDamage >= 20 (got ${barrelsWithOnDamage})`);
assert(barrelHPs.length >= 20 && barrelHPs.every(h => h === 30), `all barrel HP == 30 (got ${JSON.stringify(barrelHPs.slice(0,5))})`);

// Sanity: onDamage(10) should drop HP from 30 to 20
let damageWorks = false;
w.traverse((o) => {
  if (damageWorks) return;
  if (o.userData && o.userData.isExplodableBarrel && o.userData.onDamage) {
    const before = o.userData.barrelRef.hp;
    const ret = o.userData.onDamage(10);
    const after = o.userData.barrelRef.hp;
    if (ret === true && after === before - 10) damageWorks = true;
  }
});
assert(damageWorks, 'barrel onDamage(10) returns true and subtracts 10 HP');

// ====================================================================
//  E. Minimap data
// ====================================================================
console.log('\n[E] Minimap');
assert(ns.mapData, 'FPSGame.mapData is exposed');
if (ns.mapData) {
  assert(typeof ns.mapData === 'object', 'mapData is an object');
  assert(ns.mapData.world && ns.mapData.world.width === 110, `world.width=110 (got ${ns.mapData.world && ns.mapData.world.width})`);
  assert(ns.mapData.building, 'mapData.building present');
  assert(ns.mapData.building.floorHeights && ns.mapData.building.floorHeights.length === 4, `4 floor heights (got ${ns.mapData.building && ns.mapData.building.floorHeights && ns.mapData.building.floorHeights.length})`);
  assert(Array.isArray(ns.mapData.stairs) && ns.mapData.stairs.length === 2, `2 stairs (got ${ns.mapData.stairs && ns.mapData.stairs.length})`);
  assert(Array.isArray(ns.mapData.lamps) && ns.mapData.lamps.length >= 8, `>= 8 lamps (got ${ns.mapData.lamps && ns.mapData.lamps.length})`);
  assert(Array.isArray(ns.mapData.trees) && ns.mapData.trees.length >= 30, `>= 30 trees (got ${ns.mapData.trees && ns.mapData.trees.length})`);
  assert(Array.isArray(ns.mapData.barrels) && ns.mapData.barrels.length >= 20, `>= 20 barrels (got ${ns.mapData.barrels && ns.mapData.barrels.length})`);
  assert(ns.mapData.helipad && typeof ns.mapData.helipad.radius === 'number', 'helipad with radius');
  assert(ns.mapData.warehouse && ns.mapData.warehouse.minX === -40, 'warehouse bounds set');
  assert(ns.mapData.tunnel && ns.mapData.tunnel.x > 0, 'tunnel x set');
}

// index.html minimap canvas
import { readFileSync as _readFileSync } from 'node:fs';
const indexHtml = _readFileSync(resolve(ROOT, 'index.html'), 'utf8');
assert(/<canvas\s+id="fps-minimap"/.test(indexHtml), 'index.html has <canvas id="fps-minimap">');

// hud.js exposes setMinimap + tickMinimap
const hudSrc = _readFileSync(resolve(ROOT, 'src/hud.js'), 'utf8');
assert(/function\s+setMinimap\s*\(/.test(hudSrc), 'hud.js defines function setMinimap');
assert(/function\s+tickMinimap\s*\(/.test(hudSrc), 'hud.js defines function tickMinimap');
assert(/setMinimap,?\s*tickMinimap/.test(hudSrc), 'hud.js exports setMinimap + tickMinimap in FG.hud');

// ====================================================================
//  F. Tick barrel / weapons.js hookup (smoke: just confirm scene tick
//     exposed a barrel tick on FG, and weapons.js has the isExplodableBarrel
//     branch).
// ====================================================================
console.log('\n[F] Weapons + barrel-tick hookup');
assert(typeof ns.__barrelTick === 'function', 'FPSGame.__barrelTick is set');
const weaponsSrc = _readFileSync(resolve(ROOT, 'src/weapons.js'), 'utf8');
assert(/isExplodableBarrel/.test(weaponsSrc), 'weapons.js fireGun checks isExplodableBarrel');
assert(/onDamage/.test(weaponsSrc), 'weapons.js fireGun calls onDamage');

// ====================================================================
//  G. Regression: existing smoke-map assertions still hold
// ====================================================================
console.log('\n[G] Regression: existing round-7/8/9 invariants');
assert(ns.constants && ns.constants.WORLD, 'FPSGame.constants.WORLD still exposed');
assert(ns.constants && ns.constants.WORLD.width === 100, 'WORLD.width=100 unchanged');
assert(ns.constants && ns.constants.WORLD.depth === 100, 'WORLD.depth=100 unchanged');
assert(ns.__lights && ns.__lights.length >= 12, `__lights >= 12 (got ${ns.__lights && ns.__lights.length})`);

// ====================================================================
//  Summary
// ====================================================================
console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) {
  console.error('SMOKE-MAP-14 FAIL');
  process.exit(1);
} else {
  console.log('SMOKE-MAP-14 OK: 3 floors + stairs + outdoor + explodables + minimap all in place; no regression on round-7 map');
  process.exit(0);
}
