// tests/smoke.js
// Node-side smoke test for the player and zombie modules. Verifies:
//   1. Both files parse and (after THREE shim) run.
//   2. Player exposes the expected public surface.
//   3. Zombie spawn + state machine works against a mock player + obstacles.
//   4. takeDamage / attack / kill callbacks fire as expected.
//
// This script does NOT need a real WebGL context. It uses a minimal THREE
// stub that satisfies the geometry / material / box3 surface that player.js
// and zombie.js actually use.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
let PLAYER = fs.readFileSync(path.join(ROOT, 'src/player.js'), 'utf8');
let ZOMBIE = fs.readFileSync(path.join(ROOT, 'src/zombie.js'), 'utf8');

// Strip the ES module `import` line — we'll inject THREE as a global.
PLAYER = PLAYER.replace(/^\s*import\s*\*\s*as\s+THREE\s+from\s+['"]three['"]\s*;?/m,
  'const __THREE_FOR_PLAYER__ = __THREE__; var THREE = __THREE_FOR_PLAYER__;');
ZOMBIE = ZOMBIE.replace(/^\s*import\s*\*\s*as\s+THREE\s+from\s+['"]three['"]\s*;?/m,
  'const __THREE_FOR_ZOMBIE__ = __THREE__; var THREE = __THREE_FOR_ZOMBIE__;');

// --- Minimal THREE stub ---------------------------------------------------
function makeVec3(x = 0, y = 0, z = 0) {
  const v = {
    x, y, z, isVector3: true,
    set(x2, y2, z2) { this.x = x2; this.y = y2; this.z = z2; return this; },
    copy(w) { this.x = w.x; this.y = w.y; this.z = w.z; return this; },
    clone() { return makeVec3(this.x, this.y, this.z); },
    add(w) { this.x += w.x; this.y += w.y; this.z += w.z; return this; },
    sub(w) { this.x -= w.x; this.y -= w.y; this.z -= w.z; return this; },
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; },
    lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; },
    length() { return Math.sqrt(this.lengthSq()); },
    normalize() { const l = this.length() || 1; this.x /= l; this.y /= l; this.z /= l; return this; },
    distanceTo(w) { return Math.hypot(this.x - w.x, this.y - w.y, this.z - w.z); },
  };
  return v;
}
function makeBox3() {
  return {
    min: makeVec3(+Infinity, +Infinity, +Infinity),
    max: makeVec3(-Infinity, -Infinity, -Infinity),
    copy(b) { this.min.copy(b.min); this.max.copy(b.max); return this; },
    applyMatrix4() { return this; },
    intersectsBox(b) {
      return (
        this.min.x <= b.max.x && this.max.x >= b.min.x &&
        this.min.y <= b.max.y && this.max.y >= b.min.y &&
        this.min.z <= b.max.z && this.max.z >= b.min.z
      );
    },
  };
}
function makeMatrix4() { return { elements: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1] }; }

function makeGroup() {
  const children = [];
  const g = {
    type: 'Group',
    name: '',
    children,
    position: makeVec3(),
    rotation: { x: 0, y: 0, z: 0 },
    scale: makeVec3(1, 1, 1),
    matrixWorld: makeMatrix4(),
    add(c) { children.push(c); c.parent = g; return this; },
    remove(c) { const i = children.indexOf(c); if (i >= 0) children.splice(i, 1); return this; },
    traverse(fn) { function recurse(n) { fn(n); if (n.children) n.children.forEach(recurse); } recurse(g); },
    clone() { return makeGroup(); },
  };
  return g;
}
function makeMesh() {
  const m = {
    type: 'Mesh',
    name: '',
    position: makeVec3(),
    rotation: { x: 0, y: 0, z: 0 },
    scale: makeVec3(1, 1, 1),
    castShadow: false,
    receiveShadow: false,
    matrixWorld: makeMatrix4(),
    parent: null,
    geometry: {
      parameters: { width: 1, height: 1, depth: 1, radius: 0.5 },
      attributes: { position: { count: 0, getX: () => 0, getY: () => 0, getZ: () => 0 } },
      boundingBox: makeBox3(),
      computeVertexNormals() {},
      computeBoundingBox() {},
      dispose() {},
      setAttribute() {},
    },
    material: {
      color: 0xffffff,
      vertexColors: false,
      transparent: false,
      opacity: 1,
      roughness: 1,
      metalness: 0,
      emissive: 0x000000,
      emissiveIntensity: 0,
      dispose() {},
    },
    children: [],
    traverse(fn) { fn(this); },
  };
  return m;
}
function makeRaycaster() {
  return {
    set() {}, intersectObjects() { return []; }, far: 100,
  };
}
function makePerspectiveCamera() {
  return {
    type: 'PerspectiveCamera',
    position: makeVec3(0, 1.7, 0),
    rotation: { x: 0, y: 0, z: 0 },
    fov: 70, near: 0.05, far: 200, aspect: 1,
    updateProjectionMatrix() {},
    getWorldDirection(v) { v.set(0, 0, -1); return v; },
  };
}
function makeScene() {
  const s = {
    type: 'Scene',
    fog: null,
    children: [],
    add(c) { this.children.push(c); c.parent = this; return this; },
    remove(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); return this; },
  };
  return s;
}

const THREE = {
  Vector3: makeVec3,
  Box3: makeBox3,
  Matrix4: makeMatrix4,
  Group: makeGroup,
  Mesh: makeMesh,
  Raycaster: makeRaycaster,
  PerspectiveCamera: makePerspectiveCamera,
  Scene: makeScene,
  MeshStandardMaterial: function () { return makeMesh().material; },
  CylinderGeometry: function () { return makeMesh().geometry; },
  BoxGeometry: function () { return makeMesh().geometry; },
  PlaneGeometry: function () { return makeMesh().geometry; },
  BufferAttribute: function (arr, sz) {
    return { count: arr.length / sz, getX: (i) => arr[i * sz], getY: (i) => arr[i * sz + 1], getZ: (i) => arr[i * sz + 2] };
  },
  Fog: function () {},
  HemisphereLight: function () { return makeGroup(); },
  DirectionalLight: function () { return makeGroup(); },
  WebGLRenderer: function () {
    return {
      domElement: { tagName: 'CANVAS' },
      setPixelRatio() {}, setSize() {}, setClearColor() {},
      render() {},
    };
  },
};

global.__THREE__ = THREE;
globalThis.__THREE__ = THREE;

// --- Polyfilled window / document for the module IIFEs -------------------
const listeners = {};
const fakeDoc = {
  readyState: 'complete',
  addEventListener(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
  createElement() { return { src: '', onload: null, onerror: null }; },
  head: { appendChild() {} },
};
const fakeWin = {
  innerWidth: 800, innerHeight: 600,
  devicePixelRatio: 1,
  addEventListener(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
  removeEventListener(ev, fn) {
    const arr = listeners[ev] || [];
    const i = arr.indexOf(fn);
    if (i >= 0) arr.splice(i, 1);
  },
  setTimeout, clearInterval, setInterval,
  requestAnimationFrame: (cb) => setTimeout(() => cb(performance.now()), 16),
};
fakeWin.window = fakeWin;
fakeWin.document = fakeDoc;

vm.createContext(fakeWin);
// Expose THREE on the context's global scope.
fakeWin.__THREE__ = THREE;
vm.runInContext(PLAYER, fakeWin, { filename: 'player.js' });
vm.runInContext(ZOMBIE, fakeWin, { filename: 'zombie.js' });

// Manually publish scene + camera (the auto-init path expects them).
const ns = fakeWin.FPSGame;
ns.scene = makeScene();
ns.camera = makePerspectiveCamera();
ns.player = null;
ns.zombies = ns.zombies || [];

// --- Now invoke createPlayer() ------------------------------------------
const player = ns.createPlayer({
  walkSpeed: 4,
});
ns.player = player;

// Sanity: surface checks.
const required = [
  'camera','mesh','position','velocity','radius','height','crouchHeight',
  'hp','maxHp','alive','isCrouching','isSprinting','isGrounded','state',
  'moveSpeed','sprintMultiplier','crouchMultiplier','obstacles',
  'on','off','emit','update','takeDamage','setCrouch','respawn','dispose',
];
const missing = required.filter((k) => !(k in player));
if (missing.length) {
  console.error('FAIL: player missing keys:', missing);
  process.exit(1);
}
if (player.hp !== 100 || player.maxHp !== 100) {
  console.error('FAIL: player hp/maxHp incorrect', player.hp, player.maxHp);
  process.exit(1);
}

// Test takeDamage: -25 -> 75; emit 'damage' event.
let damageFires = 0;
player.on('damage', () => damageFires++);
player.takeDamage(25);
if (player.hp !== 75 || damageFires !== 1) {
  console.error('FAIL: takeDamage(25) expected hp=75, fires=1; got', player.hp, damageFires);
  process.exit(1);
}
player.takeDamage(80);
if (player.hp !== 0 || player.alive !== false) {
  console.error('FAIL: lethal damage did not kill player');
  process.exit(1);
}

// Respawn: hp restored, alive true.
player.respawn();
if (player.hp !== 100 || player.alive !== true) {
  console.error('FAIL: respawn did not restore player');
  process.exit(1);
}

// --- Zombie tests --------------------------------------------------------
const obstacle = makeMesh();
obstacle.geometry.boundingBox = makeBox3();
obstacle.geometry.boundingBox.min.set(-1, 0, -1);
obstacle.geometry.boundingBox.max.set( 1, 1,  1);
ns.scene.children.push(obstacle);
ns.zombieObstacles = [obstacle];

const zNormal = ns.spawnZombieAt(new THREE.Vector3(3, 0, 0), 'normal');
const zRunner = ns.spawnZombieAt(new THREE.Vector3(-3, 0, 0), 'runner');
if (!zNormal || !zRunner) {
  console.error('FAIL: spawnZombieAt returned null');
  process.exit(1);
}
if (ns.zombies.length !== 2) {
  console.error('FAIL: expected 2 zombies, got', ns.zombies.length);
  process.exit(1);
}

if (zNormal.archetype.maxHp !== 100 || zRunner.archetype.maxHp !== 60) {
  console.error('FAIL: zombie HP incorrect', zNormal.archetype.maxHp, zRunner.archetype.maxHp);
  process.exit(1);
}
if (zRunner.archetype.speed <= zNormal.archetype.speed) {
  console.error('FAIL: runner should be faster than normal');
  process.exit(1);
}

player.position.set(-3.5, 0, 0);
player.respawn();
let sawChase = false;
let sawAttack = false;
zRunner.on('attack', () => { sawAttack = true; });
for (let i = 0; i < 240; i++) {
  ns.updateAI(0.05);
  if (zRunner.state === 'chase') sawChase = true;
  if (zRunner.state === 'attack') sawAttack = true;
  if (sawAttack) break;
}
if (!sawChase) console.error('FAIL: runner never entered chase state');
if (!sawAttack) console.error('FAIL: runner never entered attack state');
if (!sawChase || !sawAttack) process.exit(1);

const hpBefore = player.hp;
for (let i = 0; i < 60; i++) {
  ns.updateAI(0.05);
}
if (player.hp >= hpBefore) {
  console.error('FAIL: zombie attack did not damage player (before', hpBefore, 'after', player.hp, ')');
  process.exit(1);
}
if (player.hp < 0) {
  console.error('FAIL: player HP went below 0');
  process.exit(1);
}

let disposed = 0;
zNormal.on('disposed', () => disposed++);
zNormal.takeDamage(zNormal.maxHp);
if (!zNormal.dying) {
  console.error('FAIL: zombie not entering dying state on lethal damage');
  process.exit(1);
}
for (let i = 0; i < 30; i++) ns.updateAI(0.05);
if (disposed === 0) {
  console.error('FAIL: zombie disposal callback never fired');
  process.exit(1);
}
if (ns.zombies.length !== 1) {
  console.error('FAIL: zombie should be removed from list after death; zombies=', ns.zombies.length);
  process.exit(1);
}

ns.zombies.length = 0;
ns.spawner = { active: false, max: 10, points: [] };
for (let i = 0; i < 12; i++) {
  ns.spawnZombieAt(new THREE.Vector3(i - 6, 0, 5), 'normal');
}
if (ns.zombies.length !== 10) {
  console.error('FAIL: spawn cap not enforced; got', ns.zombies.length);
  process.exit(1);
}

console.log('OK: all player/zombie smoke tests passed');
console.log('  player keys:', required.length, 'present');
console.log('  zombies spawned:', 12, '| cap enforced at 10');
console.log('  attack damage applied: -' + (hpBefore - player.hp) + ' HP over 3s');
console.log('  zombie death anim -> disposed event fired:', disposed);
