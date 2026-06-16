// tests/smoke-combat-damage.mjs
// Round-8 bug-fix: runtime test for the actual hit-detection chain.
// Previous smoke-gameplay only stubbed Raycaster + traversed a fake scene;
// here we boot the REAL zombie.js + weapons.js modules (with stubbed
// THREE/PointerLockControls as the other smoke tests do) and assert
// that fire() actually drops zombie HP.
//
// Failure mode being guarded against: zombie root meshes have no
// userData.isZombie flag, so gatherZombieTargets() returns [] and every
// shot is a wall hit. We assert HP changes after a forced ray hit.

import vm from 'node:vm';
import path from 'node:path';
import fs from 'node:fs';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, '..', 'src');

// --- Minimal THREE stub. Just enough to satisfy the import-time + setup
//     path of zombie.js / weapons.js. The real ray cast logic is stubbed
//     below to be deterministic.
function makeTHREE() {
  class Vector3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    clone() { return new Vector3(this.x, this.y, this.z); }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
    add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
    addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
    sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; }
    normalize() { const l = Math.hypot(this.x, this.y, this.z) || 1; this.x /= l; this.y /= l; this.z /= l; return this; }
    length() { return Math.hypot(this.x, this.y, this.z); }
    distanceTo(v) { return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z); }
    applyQuaternion(_q) { return this; }
  }
  class Object3D {
    constructor() {
      this.position = new Vector3();
      this.rotation = { x: 0, y: 0, z: 0, set(_x, _y, _z) {} };
      this.scale = { set(_x, _y, _z) {}, x: 1, y: 1, z: 1 };
      this.quaternion = { x: 0, y: 0, z: 0, w: 1, setFromRotationMatrix() {} };
      this.children = [];
      this.parent = null;
      this.userData = {};
      this.matrixWorld = { extractBasis() {} };
    }
    add(c) { this.children.push(c); c.parent = this; return this; }
    remove(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parent = null; return this; }
    traverse(fn) { fn(this); for (const c of this.children) c.traverse(fn); return this; }
    getWorldPosition(t) { return (t || new Vector3()).copy(this.position); }
    getWorldDirection(t) { return (t || new Vector3()).set(0, 0, -1); }
    localToWorld(v) { return v; }
  }
  class Group extends Object3D { constructor() { super(); this.type = 'Group'; this.name = ''; } }
  class Mesh extends Object3D {
    constructor() {
      super();
      this.type = 'Mesh';
      this.castShadow = false;
      this.geometry = {
        parameters: { height: 1, width: 0.45, depth: 0.32 },
        attributes: {
          position: { count: 24, getX: () => 0, getY: () => 0, getZ: () => 0 },
          normal: null,
        },
        setAttribute() {}, computeVertexNormals() {}, dispose() {},
      };
      this.material = {
        transparent: false, opacity: 1,
        color: { setHex() {}, getHex() { return 0; } },
        emissive: { setHex() {} }, emissiveIntensity: 0,
        userData: { flicker: false, baseEmissive: 0 },
        dispose() {},
      };
    }
  }
  class BoxGeometry { constructor(w, h, d) { this.type = 'BoxGeometry'; this.parameters = { width: w, height: h, depth: d }; this.attributes = { position: { count: 24, getX: () => 0, getY: () => 0, getZ: () => 0 } }; } computeVertexNormals() {} setAttribute() {} dispose() {} }
  class SphereGeometry { constructor() { this.type = 'SphereGeometry'; this.parameters = { radius: 0.34, width: 0.34 }; this.attributes = { position: { count: 24, getX: () => 0, getY: () => 0, getZ: () => 0 } }; } computeVertexNormals() {} setAttribute() {} dispose() {} }
  class CylinderGeometry { constructor() { this.type = 'CylinderGeometry'; this.parameters = { radiusTop: 0.05, radiusBottom: 0.05, height: 0.55, radialSegments: 6 }; this.attributes = { position: { count: 24, getX: () => 0, getY: () => 0, getZ: () => 0 } }; } computeVertexNormals() {} setAttribute() {} dispose() {} }
  class MeshStandardMaterial { constructor(opts = {}) { this.color = { setHex() {}, getHex() { return 0; } }; this.transparent = false; this.opacity = 1; this.emissive = { setHex() {} }; this.emissiveIntensity = 0; this.userData = { flicker: false }; this.dispose = () => {}; Object.assign(this, opts); } }
  class MeshBasicMaterial { constructor(opts = {}) { this.color = { setHex() {} }; this.transparent = false; this.opacity = 1; this.dispose = () => {}; Object.assign(this, opts); } }
  class PlaneGeometry { constructor() { this.type = 'PlaneGeometry'; this.parameters = { width: 0.05, height: 0.05 }; this.dispose = () => {}; } }
  class TorusGeometry { constructor() { this.type = 'TorusGeometry'; this.parameters = { radius: 0.5, tube: 0.08 }; this.dispose = () => {}; } }
  class LineBasicMaterial { constructor(opts = {}) { this.color = { setHex() {} }; this.transparent = false; this.opacity = 1; this.dispose = () => {}; } }
  class BufferGeometry { constructor() { this.attributes = { position: { count: 2, setXYZ() {}, needsUpdate: false } }; this.dispose = () => {}; } setFromPoints(_pts) { return this; } }
  class Line { constructor() { this.position = new Vector3(); this.material = { opacity: 1, dispose() {} }; this.dispose = () => {}; this.parent = null; this.renderOrder = 0; } }
  class Sprite { constructor() { this.position = new Vector3(); this.material = { opacity: 1, dispose() {} }; this.scale = new Vector3(1, 1, 1); this.dispose = () => {}; this.parent = null; this.renderOrder = 0; } }
  class SpriteMaterial { constructor(opts = {}) { this.opacity = 1; this.transparent = false; this.color = { setHex() {} }; this.dispose = () => {}; } }
  class PointLight { constructor() { this.intensity = 0; this.position = new Vector3(); this.dispose = () => {}; this.parent = null; } }
  class Quaternion { setFromRotationMatrix() { return this; } }
  class Matrix4 { makeBasis() { return this; } }
  class Raycaster { constructor() { this.far = Infinity; this.ray = { origin: new Vector3(), direction: new Vector3(0, 0, -1) }; } set(o, d) { this.ray.origin.copy(o); this.ray.direction.copy(d); return this; } intersectObjects() { return []; } }
  class Euler { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } }
  class BufferAttribute { constructor(arr, n) { this.array = arr; this.itemSize = n; } }
  class CanvasTexture { constructor() { this.colorSpace = null; } }
  class Clock { constructor() {} getDelta() { return 0.016; } }

  // globals / statics used by zombie.js's paintBlood path.
  return {
    Vector3, Group, Mesh, BoxGeometry, SphereGeometry, CylinderGeometry,
    MeshStandardMaterial, MeshBasicMaterial, PlaneGeometry, TorusGeometry,
    LineBasicMaterial, BufferGeometry, BufferAttribute, Line, Sprite, SpriteMaterial,
    PointLight, Quaternion, Matrix4, Raycaster, Euler, CanvasTexture, Clock,
    SRGBColorSpace: 'srgb',
    DoubleSide: 2,
    Color: class { constructor() {} setHex() { return this; } },
  };
}

// --- Boot a sandbox that loads zombie.js + weapons.js, exposes
//     window.FPSGame, and lets us drive a fire() at a fake zombie.
function bootSandbox() {
  const FG = {};
  const scene = {
    __nodes: [],
    add(o) { this.__nodes.push(o); o.parent = this; return o; },
    remove(o) { this.__nodes = this.__nodes.filter(n => n !== o); o.parent = null; return o; },
    children: [],
    traverse(fn) { for (const n of this.__nodes) { fn(n); for (const c of n.children || []) c.traverse && c.traverse(fn); } },
    get children() { return this.__nodes; },
  };
  FG.scene = scene;
  FG.camera = {
    position: { x: 0, y: 1.7, z: 0, clone() { return { ...this }; }, copy() {} },
    getWorldDirection() { return { x: 0, y: 0, z: -1, clone() { return { ...this }; }, copy() {}, normalize() { return this; } }; },
    getWorldPosition(t) { return (t || new (makeTHREE().Vector3)()).set(0, 1.7, 0); },
    add() {},
    remove() {},
    quaternion: { x: 0, y: 0, z: 0, w: 1 },
    matrixWorld: { extractBasis(x, _y, _z) { x.x = 1; x.y = 0; x.z = 0; return x; } },
    localToWorld(v) { return v; },
  };
  FG.controls = { isLocked: true, applyRecoil() {} };
  FG.player = { alive: true, hp: 100, maxHp: 100, position: { x: 0, y: 0, z: 0 } };
  FG.hud = { _stats: { kills: 0 }, addKillFeed() {}, onZombieKilled() {}, onZombieHit() {}, onShotFired() {}, onReloadStart() {}, onReloadComplete() {}, onWeaponSwitch() {}, setPlayerHP() {}, setWeapon() {}, updateAmmo() {}, tick() {} };
  FG.audio = { playShoot() {}, playHit() {}, playZombieDeath() {}, playEmpty() {}, playReload() {}, playGrenadeBoom() {} };

  const three = makeTHREE();
  // We override the window.FPSGame.scene's children proxy: in our sandbox
  // scene is a real object, but zombie.js calls scene.add(mesh). Use the
  // patched scene above.
  scene.add = scene.add.bind(scene);
  scene.remove = scene.remove.bind(scene);

  const sandbox = {
    window: {},
    document: {
      getElementById: () => null,
      addEventListener() {},
      readyState: 'loading',
      createElement() { return { getContext: () => ({ createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {} }), width: 0, height: 0 }; },
    },
    requestAnimationFrame: (fn) => setTimeout(() => fn(0), 0),
    setTimeout, clearTimeout, setInterval, clearInterval,
    console,
    Math, Date, JSON, Map, Set, Error, TypeError, Array, Number, Object, Symbol,
    Promise, performance: { now: () => Date.now() },
    FG,
    __SCENE__: scene,
  };
  sandbox.global = sandbox;
  sandbox.self = sandbox;
  sandbox.THREE = three; // make THREE a global so the bare `THREE.X` calls work
  vm.createContext(sandbox);
  // Inject the FG and scene into the sandbox.
  sandbox.window.FPSGame = FG;
  // The "scene" zombie.js receives via window.FPSGame.scene. Ensure it's
  // also visible as window.scene so the standard "scene.add" path works.
  sandbox.window.scene = scene;
  sandbox.window.THREE = three;
  // Stub out import so the ESM lines don't fail. We load the files as text
  // and remove the import line, then evaluate in the sandbox.
  function loadModule(rel) {
    let src = fs.readFileSync(path.join(SRC, rel), 'utf8');
    src = src.replace(/^import .*?;?\s*$/gm, ''); // strip ESM imports
    vm.runInContext(src, sandbox, { filename: rel });
  }
  loadModule('zombie.js');
  loadModule('weapons.js');
  return { FG, scene, three, sandbox };
}

const { FG, scene, three, sandbox } = bootSandbox();

// --- Wait for zombie.js to spawn its smoke zombies.
async function waitForZombie(timeoutMs = 3000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (FG.zombies && FG.zombies.length > 0) return FG.zombies[0];
    await new Promise(r => setTimeout(r, 50));
  }
  throw new Error('No zombie spawned within timeout');
}

let passed = 0, failed = 0;
function assert(cond, msg) {
  if (cond) { console.log('  PASS', msg); passed++; }
  else { console.log('  FAIL', msg); failed++; }
}

(async () => {
  console.log('[combat-damage] booting sandbox, waiting for zombie...');
  const z = await waitForZombie();
  console.log('  zombie spawned at', z.position, 'hp=', z.hp);

  // Sanity: the root mesh has isZombie tag (the bug we're guarding against).
  const rootMesh = z.parts.root;
  assert(rootMesh.userData.isZombie === true,
    'zombie root mesh is tagged with userData.isZombie');
  assert(rootMesh.userData.zombieRef === z,
    'zombie root userData.zombieRef points back to the live zombie state');
  assert(typeof z.takeDamage === 'function',
    'live zombie exposes takeDamage()');

  // Stub the Raycaster inside the weapons module so we deterministically
  // "hit" the zombie's head child. We do this by monkey-patching
  // THREE.Raycaster.prototype.intersectObjects on the stub's prototype.
  // In our stub, intersectObjects is an own-property on Raycaster instances,
  // so we patch the prototype method by replacing the per-class method.
  const headMesh = z.parts.head;
  // weapons.js uses _ray.intersectObjects(targets, true). Patch the
  // Raycaster's prototype (used by weapons.js via its module-level _ray).
  // Our sandbox shares the THREE stub with weapons.js. The Raycaster
  // instance is created inside weapons.js at module init.
  // We capture the head world position; assume a hit at that y.
  const headWorldY = z.parts.head.position.y;
  const rayClass = sandbox.window.THREE.Raycaster;
  // Patch the constructor's prototype to be available to future instances.
  // Since weapons.js already created its _ray, we need to patch that
  // instance OR patch the class. Patch the class prototype.
  rayClass.prototype.intersectObjects = function (objects /*, recursive */) {
    // Return a hit on the head child of the zombie (if it's in the list).
    if (!objects || !objects.length) return [];
    for (const o of objects) {
      if (o === rootMesh || (o.children && o.children.includes && o.children.includes(headMesh))) {
        return [{
          object: headMesh,
          point: new sandbox.window.THREE.Vector3(0, headWorldY, 0),
          face: { normal: new sandbox.window.THREE.Vector3(0, 0, 1) },
          distance: 5,
        }];
      }
    }
    return [];
  };

  // Sanity: gatherZombieTargets finds the root.
  // We need to import the weapons module's gatherZombieTargets — it's a
  // private function. Instead, drive fire() and observe HP drop.
  const hpBefore = z.hp;
  console.log('  firing 1 shot at zombie (HP before:', hpBefore, ')');

  // weapons.js fire() is exposed as FG.fire. Cooldown resets between shots,
  // so we patch FG._debugResetCooldown to bypass it.
  FG._debugResetCooldown && FG._debugResetCooldown();
  const fired = FG.fire();
  assert(fired === true, 'FG.fire() returns true on a hit-able shot');

  const hpAfter = z.hp;
  console.log('  HP after 1 headshot:', hpAfter);
  assert(hpAfter < hpBefore,
    `HP dropped after headshot: ${hpBefore} -> ${hpAfter} (delta ${hpBefore - hpAfter})`);
  // Normal zombie has maxHp=60 (set in round-5), so a 100-dmg headshot
  // one-shots it. This is the correct spec behavior — headshot is
  // "always lethal to anything but a tank". Just confirm it's now < hp.
  assert(hpAfter === 0,
    `Headshot one-shot the zombie (HP: ${hpBefore} -> ${hpAfter})`);

  // Now fire a body shot at a FRESH zombie (the previous headshot already
  // killed the first one). Spawn another one and aim at the torso. Hit
  // point Y must be below the head zone (bodyScale[1] * 0.7 + 0.5 = 1.2
  // for a normal zombie).
  const z2 = FG.spawnZombieAt(new sandbox.window.THREE.Vector3(-3, 0, 3), 'normal');
  await new Promise(r => setTimeout(r, 20));
  // Force hit at a low body Y — well below the head zone.
  rayClass.prototype.intersectObjects = function () {
    return [{
      object: z2.parts.torso,  // body, not head
      point: new sandbox.window.THREE.Vector3(0, 0.5, 0),  // mid-body, well below head
      face: { normal: new sandbox.window.THREE.Vector3(0, 0, 1) },
      distance: 5,
    }];
  };
  const hpBodyBefore = z2.hp;
  FG._debugResetCooldown && FG._debugResetCooldown();
  FG.fire();
  const hpBodyAfter = z2.hp;
  const bodyDmg = hpBodyBefore - hpBodyAfter;
  console.log('  body shot: HP', hpBodyBefore, '->', hpBodyAfter, '(damage', bodyDmg, ')');
  // Pistol base damage is 28; normal zombie HP is 60. 28 < 60 so the zombie
  // should still be alive after one body shot.
  assert(bodyDmg > 0 && bodyDmg < 50,
    `Body shot dealt > 0 and < 50 (pistol base = 28): actual ${bodyDmg}`);
  assert(z2.alive === true || z2.dying === true,
    'Zombie still alive (or in dying anim) after non-lethal body shot');

  // Summary
  console.log(`\n[combat-damage] ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => {
  console.error('[combat-damage] threw:', e);
  process.exit(2);
});
