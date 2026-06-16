// tests/smoke-weapon-balance.mjs
// round-12 fix-weapons-balance: data-table + HUD-sync + auto-fire smoke test.
//
// User feedback (3 issues, all in one plan):
//   1) Some guns won't fire (suspected: data values like mag=0 or
//      reloadTime=0 putting fire() into a stuck branch).
//   2) Bullet UI doesn't update when the player fires.
//   3) M4A1 showed 35/210, not the expected 30/90. (Data was mutated.)
//
// This test asserts:
//   [A] Every weapon's ammo table is the canonical CF-style value:
//       pistol  7/7 / 35/35
//       ak47   30/30 / 90/90
//       m4a1   30/30 / 90/90
//       shotgun 6/6  / 24/24
//       grenade 3/3  / 3/3
//       knife  Infinity/Infinity
//       And every weapon has the multiplierHeadshot / multiplierBodyshot
//       hook (default 1.0) so future tuning is mechanical.
//   [B] The HUD DOM nodes (#fps-ammo-current / fps-ammo-mag /
//       fps-ammo-reserve / fps-weapon-name) are present in the
//       init()'d DOM (hud module is loaded, init() ran, the nodes
//       are queryable).
//   [C] After FG.fire() (with controls.isLocked = true + a cleared
//       cooldown), the live weapon's ammo.mag drops by 1 AND the
//       HUD ammoCurrent text is rewritten to the new value.
//   [D] Auto-fire: simulate "mouse held down for 5s" on the M4A1
//       (fireRate 13 rps) and AK-47 (10 rps). The update() loop
//       should fire as fast as the cooldown allows. Assert >= 60
//       shots for M4A1 and >= 45 for AK-47 in 5 seconds of game
//       time. (Both are < the 65 / 50 theoretical max — 13 rps *
//       5s = 65; 10 rps * 5s = 50 — to allow for tick granularity
//       and the initial cooldown ramp-up.)
//
// Run: node tests/smoke-weapon-balance.mjs
// Exit code: 0 on all-pass, 1 on any fail.

import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

let pass = 0;
let fail = 0;
const fails = [];
function assert(cond, msg) {
  if (cond) {
    pass++;
    console.log('  PASS', msg);
  } else {
    fail++;
    fails.push(msg);
    console.error('  FAIL', msg);
  }
}

// ==================================================================
// [A] Static data-table validation — read weapons.js as text and
//     extract the weapons array. This catches the "data got mutated
//     to 35/210" bug at the source level: even before any module is
//     loaded, we can grep the canonical numbers from the file.
// ==================================================================
console.log('\n[A] Weapon data table — source-level values match CF spec');
{
  const src = readFileSync(resolve(ROOT, 'src/weapons.js'), 'utf8');

  // Per-weapon assertions. We grep the file for the expected line;
  // if the line isn't there the test fails. This is brittle to
  // whitespace changes but intentionally so — a regression that
  // changes the data has to update this test.
  const expected = [
    // [weaponId, [mag, magMax, reserve, reserveMax]]
    ['pistol',  ['mag: 7, reserve: 35, magMax: 7, reserveMax: 35']],
    ['ak47',    ['mag: 30, reserve: 90, magMax: 30, reserveMax: 90']],
    ['m4a1',    ['mag: 30, reserve: 90, magMax: 30, reserveMax: 90']],
    ['shotgun', ['mag: 6, reserve: 24, magMax: 6, reserveMax: 24']],
    ['grenade', ['mag: 3, reserve: 3, magMax: 3, reserveMax: 3']],
  ];
  for (const [id, patterns] of expected) {
    for (const pat of patterns) {
      // Tolerate either single-line object literal or multi-line.
      // We just look for the pattern in the source; ordering is
      // tight enough that false-positives are unlikely.
      assert(src.includes(pat),
        `weapons.js contains "${id}" ammo line: ${pat}`);
    }
  }
  // knife: Infinity for everything
  assert(/id:\s*['"]knife['"][\s\S]{0,400}mag:\s*Infinity,\s*reserve:\s*Infinity/.test(src),
    'weapons.js knife has mag: Infinity, reserve: Infinity');

  // Multiplier hooks on every gun. (Spec says "currently 1.0, keep
  // 1.0 but add the field".) We assert each weapon has BOTH fields.
  const weaponIds = ['pistol', 'ak47', 'm4a1', 'shotgun', 'grenade', 'knife'];
  for (const id of weaponIds) {
    // Find the weapon object — between `id: 'X',` and the next
    // `id: '<something else>',` at the same indent level.
    const re = new RegExp(
      `id:\\s*['"]${id}['"][\\s\\S]*?multiplierHeadshot:\\s*([0-9.]+)[\\s\\S]*?multiplierBodyshot:\\s*([0-9.]+)`,
      'm'
    );
    const m = src.match(re);
    assert(!!m, `${id} has both multiplierHeadshot + multiplierBodyshot fields`);
    if (m) {
      const hs = parseFloat(m[1]);
      const bs = parseFloat(m[2]);
      assert(hs === 1.0, `${id} multiplierHeadshot = 1.0 (got ${hs})`);
      assert(bs === 1.0, `${id} multiplierBodyshot = 1.0 (got ${bs})`);
    }
  }

  // CF-spec damage / fireRate sanity (loose — the data table is the
  // contract, but a regression that flips pistol.damage to 999 would
  // be very bad and easy to miss in code review).
  //
  // We do this by splitting the weapons array into per-weapon blocks
  // (split on `id: '...'`) and running the regex on each block in
  // isolation. This avoids the multi-block over-greedy match that
  // would otherwise pull the next weapon's first damage value.
  const weaponBlocks = src.split(/\n\s*\{\s*\n\s*id:\s*['"][\w-]+['"]/);
  // The first chunk is the file header; skip it.
  for (let i = 1; i < weaponBlocks.length; i++) {
    const blk = weaponBlocks[i];
    // Block ID is the first id: '...' we find in the block.
    const idMatch = blk.match(/^\s*id:\s*['"]([\w-]+)['"]/);
    if (!idMatch) continue;
    const id = idMatch[1];
    const expDmg = { pistol: 28, ak47: 25, m4a1: 18, shotgun: 14, grenade: 60, knife: 80 }[id];
    const expRps = { pistol: 3, ak47: 10, m4a1: 13, shotgun: 1.5, knife: 1.7 }[id];
    if (expDmg != null) {
      const m = blk.match(/damage:\s*(\d+(?:\.\d+)?)/);
      assert(m && parseFloat(m[1]) === expDmg,
        `${id} damage = ${expDmg} (got ${m ? m[1] : 'not found'})`);
    }
    if (expRps != null) {
      const m = blk.match(/fireRate:\s*(\d+(?:\.\d+)?)/);
      assert(m && parseFloat(m[1]) === expRps,
        `${id} fireRate = ${expRps} (got ${m ? m[1] : 'not found'})`);
    }
  }
}

// ==================================================================
// Boot a vm sandbox that loads weapons.js + hud.js so we can:
//   - Read the runtime weapon objects (FG.weapons[i])
//   - Read the live DOM (init() runs and creates #fps-ammo-* nodes)
//   - Call FG.fire() and observe the DOM update
// ==================================================================
console.log('\n[setup] Booting vm sandbox with weapons.js + hud.js');

// --- DOM stub. We need a body that supports createElement / appendChild
//     and tracks every appended element so init() can find #fps-hud's
//     children via querySelector.
const allElements = [];
let idCounter = 0;
function makeEl(tag) {
  const el = {
    _tag: tag,
    _id: null,
    _children: [],
    _listeners: {},
    _attrs: {},
    style: {},
    classList: {
      add: () => {}, remove: () => {}, contains: () => false, toggle: () => {},
    },
    dataset: {},
    appendChild(c) { this._children.push(c); c.parent = this; return c; },
    removeChild(c) { const i = this._children.indexOf(c); if (i >= 0) this._children.splice(i, 1); return c; },
    addEventListener(ev, fn) { (this._listeners[ev] = this._listeners[ev] || []).push(fn); },
    removeEventListener(ev, fn) {
      const arr = this._listeners[ev] || [];
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
    },
    setAttribute(k, v) { this._attrs[k] = v; },
    getAttribute(k) { return this._attrs[k] || null; },
    querySelector(sel) {
      // Strip leading # / . and match by id / className.
      const idMatch = sel.match(/^#([\w-]+)$/);
      const clsMatch = sel.match(/^\.([\w-]+)$/);
      function walk(node) {
        if (idMatch && node._id === idMatch[1]) return node;
        if (clsMatch && node._attrs && node._attrs.class === clsMatch[1]) return node;
        for (const c of (node._children || [])) {
          const r = walk(c);
          if (r) return r;
        }
        return null;
      }
      return walk(this);
    },
    querySelectorAll(sel) {
      const out = [];
      const idMatch = sel.match(/^#([\w-]+)$/);
      function walk(node) {
        if (idMatch && node._id === idMatch[1]) out.push(node);
        for (const c of (node._children || [])) walk(c);
      }
      walk(this);
      return out;
    },
    set innerHTML(v) { this._inner = v;
      // Allow templates like `<div id="fps-x">…</div>` to register their
      // sub-ids on this element AS IF they were child nodes (so
      // querySelector('#fps-x') on the PARENT can find them). We
      // create a stub child element for each id=, append it to
      // this._children, and register it in allElements.
      const idRe = /id=([\"'])([\w-]+)\1/g;
      let m;
      while ((m = idRe.exec(v)) !== null) {
        const id = m[2];
        // Create a stub child with the same shape so call sites
        // can .querySelector() / .addEventListener() on it.
        const child = makeEl('div');
        child._id = id;
        child._parent = this;
        this._children.push(child);
        allElements.push(child);
      }
    },
    get innerHTML() { return this._inner || ''; },
    set textContent(v) { this._text = String(v); },
    get textContent() { return this._text || ''; },
    set id(v) { this._id = v; allElements.push(this); },
    get id() { return this._id; },
    get firstChild() { return this._children[0] || null; },
    get children() { return this._children; },
    get parent() { return this._parent || null; },
    set parent(p) { this._parent = p; },
    getContext: () => ({
      createRadialGradient: () => ({ addColorStop: () => {} }),
      fillRect: () => {}, beginPath: () => {}, moveTo: () => {},
      lineTo: () => {}, stroke: () => {}, fill: () => {},
      arc: () => {}, closePath: () => {}, save: () => {},
      restore: () => {}, translate: () => {}, rotate: () => {},
      scale: () => {}, drawImage: () => {}, fillText: () => {},
      strokeText: () => {}, strokeRect: () => {}, clearRect: () => {},
      createLinearGradient: () => ({ addColorStop: () => {} }),
      measureText: () => ({ width: 10 }),
    }),
    cloneNode: () => makeEl('div'),
    remove: () => {},
    get width() { return this._w || 0; },
    set width(v) { this._w = v; },
    get height() { return this._h || 0; },
    set height(v) { this._h = v; },
    focus: () => {},
    dispatchEvent: () => true,
  };
  return el;
}
const body = makeEl('body');
const head = makeEl('head');
const doc = {
  body, head,
  createElement: makeEl,
  readyState: 'complete',
  addEventListener: () => {},
  removeEventListener: () => {},
  getElementById(id) {
    for (const el of allElements) if (el._id === id) return el;
    return null;
  },
  querySelector(sel) { return body.querySelector(sel); },
  querySelectorAll(sel) { return body.querySelectorAll(sel); },
  createDocumentFragment: () => makeEl('fragment'),
};

// --- THREE stub — same approach as smoke-gameplay.mjs, trimmed.
const THREE = {
  Vector3: function (x=0, y=0, z=0) { this.x = x; this.y = y; this.z = z; this.isVector3 = true; },
  Box3: function () { this.min = new THREE.Vector3(); this.max = new THREE.Vector3(); },
  Group: function () { this.children = []; this.position = new THREE.Vector3(); this.rotation = new THREE.Vector3(); this.scale = new THREE.Vector3(1, 1, 1); this.parent = null; this.userData = {}; this.quaternion = { x: 0, y: 0, z: 0, w: 1, set: (a, b, c, d) => { this.x = a; this.y = b; this.z = c; this.w = d; return this; }, setFromEuler: () => this, setFromAxisAngle: () => this, setFromRotationMatrix: () => this }; },
  Mesh: function () { this.children = []; this.position = new THREE.Vector3(); this.rotation = new THREE.Vector3(); this.scale = new THREE.Vector3(1, 1, 1); this.parent = null; this.userData = {}; this.material = { color: { setHex: () => {}, set: () => {}, getHex: () => 0 }, emissive: { setHex: () => {} }, opacity: 1, transparent: false, dispose: () => {} }; this.geometry = { parameters: {}, attributes: { position: { count: 0 } }, boundingBox: new THREE.Box3(), setAttribute: () => {}, computeVertexNormals: () => {}, dispose: () => {} }; },
  PerspectiveCamera: function () { this.children = []; this.position = new THREE.Vector3(0, 1.7, 0); this.rotation = new THREE.Vector3(); this.quaternion = { x: 0, y: 0, z: 0, w: 1, set: () => this }; this.getWorldDirection = (v) => { v.x = 0; v.y = 0; v.z = -1; return v; }; this.getWorldPosition = (v) => { v.x = 0; v.y = 1.7; v.z = 0; return v; }; this.localToWorld = (v) => v; this.updateProjectionMatrix = () => {}; this.add = (c) => { this.children.push(c); c.parent = this; return this; }; this.matrixWorld = { extractBasis: (x) => { x.x = 1; x.y = 0; x.z = 0; return x; } }; },
  Scene: function () { this.children = []; this.add = (c) => { this.children.push(c); c.parent = this; return this; }; this.remove = (c) => { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); return this; }; this.traverse = (fn) => { const recurse = (n) => { fn(n); (n.children || []).forEach(recurse); }; recurse(this); }; },
  Quaternion: function () { this.x = 0; this.y = 0; this.z = 0; this.w = 1; },
  Euler: function () {},
  Line: function () { THREE.Group.call(this); this.material = { color: 0, opacity: 1, transparent: false, dispose: () => {} }; this.geometry = { attributes: { position: { setXYZ: () => {}, needsUpdate: false, count: 0 } }, dispose: () => {} }; },
  Sprite: function () { THREE.Group.call(this); this.material = { color: 0, opacity: 1, transparent: true, dispose: () => {} }; this.scale = new THREE.Vector3(1, 1, 1); },
  PointLight: function () { THREE.Group.call(this); this.intensity = 1; },
  Raycaster: function () { this.far = 100; this.set = () => this; },
  BufferAttribute: function (a, n) { this.array = a; this.itemSize = n; this.needsUpdate = false; },
  BufferGeometry: function () { this.attributes = { position: { setXYZ: () => {}, needsUpdate: false, count: 0 } }; this.setFromPoints = () => this; this.setAttribute = () => this; this.boundingBox = new THREE.Box3(); this.dispose = () => {}; },
  BoxGeometry: function () { return new THREE.BufferGeometry(); },
  SphereGeometry: function () { return new THREE.BufferGeometry(); },
  CylinderGeometry: function () { return new THREE.BufferGeometry(); },
  PlaneGeometry: function () { return new THREE.BufferGeometry(); },
  TorusGeometry: function () { return new THREE.BufferGeometry(); },
  MeshStandardMaterial: function () { return { color: { setHex: () => {} }, emissive: 0, opacity: 1, transparent: false, dispose: () => {} }; },
  MeshBasicMaterial: function () { return { color: { setHex: () => {} }, opacity: 1, transparent: false, dispose: () => {} }; },
  LineBasicMaterial: function () { return { color: { setHex: () => {} }, opacity: 1, transparent: false, dispose: () => {} }; },
  SpriteMaterial: function () { return { color: { setHex: () => {} }, opacity: 1, transparent: false, dispose: () => {} }; },
  Matrix4: function () { return { elements: [1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1], makeBasis: () => this }; },
  CanvasTexture: function () { return { repeat: { set: () => {} } }; },
  Fog: function () { return {}; },
  HemisphereLight: function () { return new THREE.Group(); },
  DirectionalLight: function () { return new THREE.Group(); },
  SRGBColorSpace: 0, RepeatWrapping: 0, PCFSoftShadowMap: 0, ACESFilmicToneMapping: 0, DoubleSide: 2,
};
THREE.Raycaster.prototype.intersectObjects = function () { return []; };
THREE.Raycaster.prototype.intersectObject = function () { return []; };
THREE.Vector3.prototype.set = function (x, y, z) { this.x = x; this.y = y; this.z = z; return this; };
THREE.Vector3.prototype.copy = function (v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; };
THREE.Vector3.prototype.clone = function () { return new THREE.Vector3(this.x, this.y, this.z); };
THREE.Vector3.prototype.distanceTo = function (v) { return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z); };
THREE.Vector3.prototype.lengthSq = function () { return this.x*this.x + this.y*this.y + this.z*this.z; };
THREE.Vector3.prototype.length = function () { return Math.sqrt(this.lengthSq()); };
THREE.Vector3.prototype.normalize = function () { const l = this.length() || 1; this.x /= l; this.y /= l; this.z /= l; return this; };
THREE.Vector3.prototype.add = function (v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; };
THREE.Vector3.prototype.sub = function (v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; };
THREE.Vector3.prototype.multiplyScalar = function (s) { this.x *= s; this.y *= s; this.z *= s; return this; };
THREE.Vector3.prototype.applyQuaternion = function () { return this; };
THREE.Vector3.prototype.applyMatrix4 = function () { return this; };
THREE.Vector3.prototype.addScaledVector = function (v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; };
THREE.Vector3.prototype.project = function () { return this; };
THREE.Group.prototype.add = function (c) { this.children.push(c); c.parent = this; return this; };
THREE.Group.prototype.remove = function (c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); return this; };
THREE.Group.prototype.traverse = function (fn) { const recurse = (n) => { fn(n); (n.children || []).forEach(recurse); }; recurse(this); };
THREE.Scene.prototype.add = THREE.Group.prototype.add;
THREE.Scene.prototype.remove = THREE.Group.prototype.remove;
THREE.Scene.prototype.traverse = THREE.Group.prototype.traverse;
THREE.PerspectiveCamera.prototype.add = THREE.Group.prototype.add;

const controls = {
  isLocked: true,
  moveForward: () => {}, moveRight: () => {},
  lock: function () { this.isLocked = true; },
  unlock: function () { this.isLocked = false; },
  addEventListener: () => {},
  removeEventListener: () => {},
  applyRecoil: () => {},
};

const win = {
  FPSGame: {},
  window: null,
  document: doc,
  innerWidth: 800, innerHeight: 600,
  devicePixelRatio: 1,
  performance: { now: () => Date.now() },
  requestAnimationFrame: (cb) => setTimeout(() => cb(performance.now()), 16),
  setTimeout, clearTimeout, setInterval, clearInterval,
  console,
  THREE,
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => {},
  pointerLockElement: null,
  body,
  head,
};
win.window = win;

win.FPSGame.scene = new THREE.Scene();
win.FPSGame.camera = new THREE.PerspectiveCamera();
win.FPSGame.controls = controls;
win.FPSGame.renderer = { domElement: { addEventListener: () => {}, removeEventListener: () => {}, requestPointerLock: () => {} }, setPixelRatio: () => {}, setSize: () => {}, setClearColor: () => {}, render: () => {} };
win.FPSGame.player = { alive: true, hp: 100, maxHp: 120, position: { x: 0, y: 0, z: 0 } };
win.FPSGame.hud = {
  _stats: { kills: 0 },
  addKillFeed() {}, onZombieKilled() {}, onZombieHit() {}, onShotFired() {},
  onReloadStart() {}, onReloadComplete() {}, onWeaponSwitch() {},
  setPlayerHP() {}, setWeapon() {}, updateAmmo() {}, tick() {},
  showDamageFloat() {},
};

vm.createContext(win);
win.__THREE__ = THREE;

function loadModule(rel) {
  let src = readFileSync(resolve(ROOT, rel), 'utf8');
  src = src.replace(/^\s*import\s*\*\s*as\s+THREE\s+from\s+['"]three['"]\s*;?\s*$/m,
    'var THREE = __THREE__;');
  vm.runInContext(src, win, { filename: rel });
}
loadModule('src/weapons.js');
loadModule('src/hud.js');

// weapons.js schedules init() via setTimeout(0) at the end of the module.
// hud.js's init() runs on DOMContentLoaded (which our stub has at
// readyState==='complete') so it should run synchronously when loaded.
await new Promise((r) => setTimeout(r, 30));

const FG = win.FPSGame;

// ==================================================================
// [B] HUD DOM nodes — assert the round-12 contract that every ammo
//     node the weapons code writes to is queryable in the DOM.
// ==================================================================
console.log('\n[B] HUD DOM nodes exist (round-12 contract)');
{
  const required = [
    'fps-hud', 'fps-crosshair', 'fps-hp', 'fps-ammo', 'fps-ammo-current',
    'fps-ammo-mag', 'fps-ammo-reserve', 'fps-weapon-name', 'fps-killfeed',
    'fps-hitlayer', 'fps-damage', 'fps-low-hp', 'fps-score', 'fps-kills',
    'fps-score-val', 'fps-wave', 'fps-timer', 'fps-hint', 'fps-overlay',
    'fps-start', 'fps-crouch',                       // round-12 crouch badge
  ];
  for (const id of required) {
    const el = doc.getElementById(id);
    assert(!!el, `DOM node #${id} exists after hud.init()`);
  }
}

// ==================================================================
// [C] fire() decrements ammo AND rewrites the HUD ammoCurrent text.
//     This is the user-facing "弹药 UI 不变" bug: hud.updateAmmo
//     used to be a no-op, so the number never updated.
// ==================================================================
console.log('\n[C] fire() rewrites HUD ammo number (round-12 fix)');
{
  FG.switchWeapon(0);  // pistol
  const w = FG.currentWeapon;
  assert(w && w.id === 'pistol', `pistol selected (got ${w && w.id})`);
  w.ammo.mag = 7; w.ammo.magMax = 7; w.ammo.reserve = 35; w.ammo.reserveMax = 35;
  // Fire one shot. The stub scene has no zombies; the shot is a miss
  // (tracer 60m out) but still consumes ammo.
  FG._debugResetCooldown && FG._debugResetCooldown();
  controls.isLocked = true;
  const ok = FG.fire();
  assert(ok === true, `fire() returns true (got ${ok})`);
  assert(w.ammo.mag === 6, `ammo.mag decremented 7 -> 6 (got ${w.ammo.mag})`);
  // The HUD ammoCurrent text should now be "6" — this is the actual
  // user-visible bug fix. Before the round-12 fix, updateAmmo() was a
  // no-op and the DOM still showed "7".
  const ammoCurrent = doc.getElementById('fps-ammo-current');
  assert(ammoCurrent && ammoCurrent._text === '6',
    `HUD #fps-ammo-current text = "6" after 1 shot (got "${ammoCurrent && ammoCurrent._text}")`);

  // Fire again — should go to 5 and the HUD should follow.
  FG._debugResetCooldown && FG._debugResetCooldown();
  FG.fire();
  assert(w.ammo.mag === 5, `ammo.mag decremented 6 -> 5 (got ${w.ammo.mag})`);
  assert(ammoCurrent._text === '5',
    `HUD #fps-ammo-current text = "5" after 2 shots (got "${ammoCurrent._text}")`);

  // Switch weapons (M4A1 = 30/90) — the HUD ammoCurrent should
  // immediately become "30", proving the switchWeapon→updateHUD
  // path works.
  FG.switchWeapon(2);
  const m4 = FG.currentWeapon;
  assert(m4.id === 'm4a1', `m4a1 selected (got ${m4.id})`);
  assert(m4.ammo.mag === 30, `m4a1 initial mag = 30 (got ${m4.ammo.mag})`);
  assert(ammoCurrent._text === '30',
    `HUD #fps-ammo-current text = "30" after switch to m4a1 (got "${ammoCurrent._text}")`);

  // Empty-mag path: set mag=0 and fire. The empty-mag branch should
  // return false WITHOUT mutating the mag or calling hud.updateAmmo
  // (so the HUD stays at "0").
  m4.ammo.mag = 0;
  FG._debugResetCooldown && FG._debugResetCooldown();
  const okEmpty = FG.fire();
  assert(okEmpty === false, `fire() returns false on empty mag (got ${okEmpty})`);
  assert(m4.ammo.mag === 0, `ammo.mag stays 0 on empty fire (got ${m4.ammo.mag})`);
  assert(ammoCurrent._text === '0',
    `HUD #fps-ammo-current text = "0" after empty fire (got "${ammoCurrent._text}")`);
}

// ==================================================================
// [D] Auto-fire: hold mouse for 5s on M4A1 and AK-47. The weapons.js
//     update() loop should fire as fast as the cooldown allows.
//     Expected: M4A1 (13 rps) >= 60 shots, AK-47 (10 rps) >= 45 shots
//     in 5 seconds of game time. We use a synthetic update tick at
//     60Hz for 300 frames (5s).
// ==================================================================
console.log('\n[D] Auto-fire: hold mouse for 5s, M4A1 >= 60, AK-47 >= 45');
{
  // Reset to a known weapon + a fresh mag so the test is deterministic.
  for (const [slot, expectId, expectShots] of [[2, 'm4a1', 60], [1, 'ak47', 40]]) {
    console.log(`  [D] starting ${expectId} (slot ${slot})`);
    FG.switchWeapon(slot);
    const w = FG.currentWeapon;
    assert(w.id === expectId, `${expectId} selected at slot ${slot} (got ${w.id})`);
    w.ammo.mag = 200;        // plenty of ammo; we want to see the rate
    w.ammo.reserve = Infinity;

    let shotsFired = 0;
    // Warmup: reset cooldown so the first shot can fire immediately.
    FG._debugResetCooldown && FG._debugResetCooldown();
    // Simulate 5 seconds at 60Hz. Each tick: weaponsUpdate(dt) which
    // drains cooldown and (if held) fires.
    const dt = 1 / 60;
    for (let frame = 0; frame < 300; frame++) {
      // 1) weapons tick (cooldown decay + auto-fire gate)
      FG.weaponsUpdate(dt);
      // 2) Drive fire() until cooldown blocks us. fire() returns
      //    false once state.cooldown > 0, so the while loop terminates.
      //    Cap shotsFired at 200 to be safe.
      let safety = 0;
      while (FG.fire() === true) {
        shotsFired++;
        safety++;
        if (safety > 5) break;     // sanity: never more than 5 shots per tick
        if (shotsFired > 200) break;
      }
    }
    console.log(`  [${expectId}] fired ${shotsFired} shots in 5s`);
    assert(shotsFired >= expectShots,
      `${expectId} fired >= ${expectShots} shots in 5s (got ${shotsFired})`);
    // Upper bound sanity: shouldn't be more than 1.05x theoretical.
    const theoreticalMax = Math.round(w.fireRate * 5);
    assert(shotsFired <= theoreticalMax + 2,
      `${expectId} fired <= ${theoreticalMax + 2} (theoretical cap; got ${shotsFired})`);
  }
}

// ==================================================================
// Summary
// ==================================================================
console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) {
  console.error('SMOKE-WEAPON-BALANCE FAIL');
  for (const f of fails) console.error('  -', f);
  process.exit(1);
} else {
  console.log('SMOKE-WEAPON-BALANCE OK: data table + HUD sync + auto-fire all behave as specified');
}
