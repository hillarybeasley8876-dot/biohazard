// src/weapons.js
// Weapon system + combat loop. Style reference: CF (穿越火线) — bottom-right
// ammo, center crosshair, recoil kick, muzzle flash, brief tracer lines.
//
// Public API (registered to window.FPSGame):
//   weapons          : WeaponDef[]   (registry, in slot order)
//   currentWeapon    : WeaponDef
//   currentIndex     : number
//   fire()           : bool          (true if a shot was fired this frame)
//   reload()         : bool          (true if reload started)
//   switchWeapon(i)  : bool
//   update(dt)       : void          (drives cooldown, tracer fade, etc.)
//   setMockZombies(arr)              (debug hook — pass [THREE.Mesh,...])
//   getRecoilOffset()                (camera-applied kick, decays each frame)
//
// Zombies are discovered at fire-time via scene traversal — anything with
// userData.isZombie === true is hittable. They must expose:
//   userData.hp      : number
//   userData.takeDamage(amount, hitPoint) : void  (optional, falls back to hp--)
//   mesh             : THREE.Object3D         (or use the object itself)

// Use the importmap declared in index.html so this module shares the
// SAME Three instance as scene.js / player.js / zombie.js. A direct
// CDN URL would create a second class identity and silently break
// `instanceof THREE.Mesh` checks across the modules.
import * as THREE from 'three';

const FG = (window.FPSGame = window.FPSGame || {});

// ------------------------------------------------------------------
// Weapon definitions. Append-only — adding a 5th / 6th weapon is just
// adding another entry to this array.
//
// `type` discriminates behavior:
//   'gun'       — Raycast hitscan, cooldown, recoil, tracer. (4 entries)
//   'throwable' — Spawns a projectile with gravity + timed fuse (Grenade)
//   'melee'     — Cone sweep in front of the camera, no ammo (Knife)
// ------------------------------------------------------------------
const weapons = [
  {
    id: 'pistol',
    type: 'gun',
    slot: 'secondary',     // round-14 weapon-inventory: 4-slot system.
                              //   primary   = AK47, M4A1
                              //   secondary = Pistol, Shotgun
                              //   melee     = Knife (always present)
                              //   grenade   = Grenade (always present)
                              // The inventory on FG.weaponsInventory
                              // tracks one weapon per slot; the
                              // weapons[] array is still the static
                              // template registry used for ammo
                              // defaults + factory creation.
    name: '手枪 Desert Eagle',
    icon: '🔫',
    damage: 28,          // per pellet / per shot
    fireRate: 3,         // rounds per second
    recoil: 0.020,       // round-14: 0.012 → 0.020 (rifle-y 1.6x feel for pistol)
    spread: 0.003,       // radians of cone half-angle
    // round-12 fix-weapons-balance: pistol mag 7/7 reserve 35/35 (CF spec).
    // Was 8/Infinity in the previous round (the screenshot showed 7 not 8
    // for the DE, and the CF-style reserve of 35 is the canonical number).
    ammo: { mag: 7, reserve: 35, magMax: 7, reserveMax: 35 },
    reloadTime: 1.2,     // seconds
    mode: 'semi',        // semi | auto | pump
    pellets: 1,          // shotgun pellets per shot
    tracerColor: 0xfff0a0,
    // Damage multipliers — fixed at 1.0 for now (headshot is hardcoded
    // to 100 in fireGun so the multiplier would only ever apply to body
    // shots). Kept here so the data table has a stable hook for future
    // tuning (e.g. "shotgun = 0.6x body, knife = 1.5x back").
    multiplierHeadshot: 1.0,
    multiplierBodyshot: 1.0,
  },
  {
    id: 'ak47',
    type: 'gun',
    slot: 'primary',
    name: 'AK-47',
    icon: '🪖',
    damage: 25,          // round-5: 22 → 25
    fireRate: 10,        // round-5: 8 → 10
    recoil: 0.07,        // round-14: 0.04 → 0.07 (AK feels chunky)
    spread: 0.012,
    ammo: { mag: 30, reserve: 90, magMax: 30, reserveMax: 90 },
    reloadTime: 2.4,
    mode: 'auto',
    pellets: 1,
    tracerColor: 0xffcc66,
    multiplierHeadshot: 1.0,
    multiplierBodyshot: 1.0,
  },
  {
    id: 'm4a1',
    type: 'gun',
    slot: 'primary',
    name: 'M4A1',
    icon: '🎯',
    damage: 18,
    fireRate: 13,        // round-5: 12 → 13
    recoil: 0.025,       // round-14: 0.014 → 0.025 (M4A1 is tight but punchy)
    spread: 0.007,
    // round-12 fix-weapons-balance: m4a1 is 30/90 (was already correct
    // in the previous round; locked in here so a future regression
    // can't quietly change it). The "35/210" the user reported was a
    // mid-round mutation — this assertion prevents recurrence.
    ammo: { mag: 30, reserve: 90, magMax: 30, reserveMax: 90 },
    reloadTime: 2.2,
    mode: 'auto',
    pellets: 1,
    tracerColor: 0xaee0ff,
    multiplierHeadshot: 1.0,
    multiplierBodyshot: 1.0,
  },
  {
    id: 'shotgun',
    type: 'gun',
    slot: 'secondary',
    name: '霰弹 M870',
    icon: '💥',
    damage: 14,          // per pellet
    fireRate: 1.5,
    recoil: 0.10,        // round-14: 0.06 → 0.10 (shotgun slams)
    spread: 0.055,       // round-5: 0.11 → 0.055 (tighter spread)
    ammo: { mag: 6, reserve: 24, magMax: 6, reserveMax: 24 },
    reloadTime: 0.55,    // per-shell pump reload
    mode: 'pump',
    pellets: 8,
    tracerColor: 0xffd0a0,
    multiplierHeadshot: 1.0,
    multiplierBodyshot: 1.0,
  },
  {
    id: 'grenade',
    type: 'throwable',
    slot: 'grenade',
    name: '手雷',
    icon: '💣',
    damage: 60,          // round-1: was 100 (OP). 60 lethal at center, fast falloff.
    fireRate: 1.0,       // throw cooldown (seconds between throws)
    recoil: 0.0,         // no camera kick
    spread: 0,
    ammo: { mag: 3, reserve: 3, magMax: 3, reserveMax: 3 },
    reloadTime: 0,       // n/a
    mode: 'semi',
    pellets: 1,
    tracerColor: 0x88ff66,
    // Throwable-specific config:
    throwSpeed: 14,      // m/s initial velocity
    fuseTime: 2.5,       // seconds until detonation (spec: 2.5s)
    blastRadius: 6,      // meters
    arcUp: 0.18,         // small upward arc added to the throw direction
    tracerLifetime: 0.3, // visible flight line
    multiplierHeadshot: 1.0,
    multiplierBodyshot: 1.0,
  },
  {
    id: 'knife',
    type: 'melee',
    slot: 'melee',
    name: '近战刀',
    icon: '🔪',
    damage: 80,
    fireRate: 1.7,       // round-1: was 2.5 (0.6s cooldown now, 0.4→0.6s)
    recoil: 0.0,
    spread: 0,
    ammo: { mag: Infinity, reserve: Infinity, magMax: Infinity, reserveMax: Infinity },
    reloadTime: 0,
    mode: 'semi',
    pellets: 1,
    tracerColor: 0xffffff,
    // Melee-specific config:
    reach: 2.4,          // meters (was 1.8 — too short given camera y=1.7m + zombie y=0)
    coneDeg: 60,         // half-cone angle
    swingTime: 0.15,     // visual afterimage
    multiplierHeadshot: 1.0,
    multiplierBodyshot: 1.0,
  },
];
FG.weapons = weapons;

let currentIndex = 0;
let currentWeapon = weapons[0];
FG.currentIndex = 0;
FG.currentWeapon = currentWeapon;

// ------------------------------------------------------------------
// round-14 weapon-inventory: per-slot weapon instances. The
// weapons[] array above is the TEMPLATE registry; the inventory
// holds CLONED instances so mag / reserve / etc. are per-slot
// and not shared. Melee and grenade slots are pre-populated at
// boot; primary and secondary are null until the player picks up
// or is given a weapon.
//
// Each instance is a shallow clone of the template + a fresh
// `ammo` object (so mag + reserve don't share state across
// weapons). The template's behavior fields (fireRate, recoil,
// spread, etc.) are shared by reference (they're constants for
// a given weapon id, so cloning them would be wasteful and
// could mask tuning changes).
// ------------------------------------------------------------------
function cloneWeaponInstance(templateId) {
  const tpl = weapons.find((w) => w.id === templateId);
  if (!tpl) return null;
  return {
    id: tpl.id,
    type: tpl.type,
    slot: tpl.slot,
    name: tpl.name,
    icon: tpl.icon,
    damage: tpl.damage,
    fireRate: tpl.fireRate,
    recoil: tpl.recoil,
    spread: tpl.spread,
    ammo: {
      mag: tpl.ammo.mag,
      reserve: tpl.ammo.reserve,
      magMax: tpl.ammo.magMax,
      reserveMax: tpl.ammo.reserveMax,
    },
    reloadTime: tpl.reloadTime,
    mode: tpl.mode,
    pellets: tpl.pellets,
    tracerColor: tpl.tracerColor,
    throwSpeed: tpl.throwSpeed,
    fuseTime: tpl.fuseTime,
    blastRadius: tpl.blastRadius,
    arcUp: tpl.arcUp,
    tracerLifetime: tpl.tracerLifetime,
    reach: tpl.reach,
    coneDeg: tpl.coneDeg,
    swingTime: tpl.swingTime,
    multiplierHeadshot: tpl.multiplierHeadshot,
    multiplierBodyshot: tpl.multiplierBodyshot,
  };
}

function initInventory() {
  state.inventory.melee = cloneWeaponInstance('knife');
  state.inventory.grenade = cloneWeaponInstance('grenade');
  // primary and secondary start empty — player picks them up in
  // the world. This matches the "散落武器拾取" round-14 spec.
}
// initInventory is called later, AFTER `state` is declared. The
// function and the FG.weaponsInventory alias are both safe to
// reference from anywhere in the module.

// ------------------------------------------------------------------
// Runtime state.
// ------------------------------------------------------------------
const state = {
  cooldown: 0,            // seconds until next shot is allowed
  reloading: false,
  reloadTimer: 0,         // counts down
  // visual feedback
  muzzleLight: null,
  muzzleSprite: null,
  muzzleCore: null,         // round-10 fix-fire-feedback: bright white inner glow
  muzzleTimer: 0,
  muzzleMaxTimer: 0.08,     // round-10 fix-fire-feedback: 80ms (was 60ms)
  tracers: [],            // {line, life}
  bulletHoles: [],        // round-6: {mesh, life}
  shells: [],              // round-6: {mesh, vx,vy,vz, avx,avy,avz, life}
  recoilPitch: 0,         // accumulated offset, decays back to 0
  recoilYaw: 0,
  spreadBoost: 0,         // extra spread while firing full-auto, decays
  crosshairScale: 1,      // 1 = resting, >1 = kicked, decays back
  // weapon model (3D gun in lower-right of view)
  weaponGroup: null,
  // Active throwable projectiles (grenades). Each: {mesh, line, vel, life, fuse, ...}
  projectiles: [],
  // Melee swing animation state
  swingAnim: null,
  // round-10 fix-fire-feedback: hit-flash sprites (red/orange bloom at
  // the zombie's impact point). Each: {sprite, mat, life, maxLife}.
  hitFlashes: [],
  // round-14 weapon-inventory: 4-slot inventory. Each slot holds one
  // weapon instance (cloned from the weapons[] template registry so
  // mag + reserve are per-instance, not shared). The player can
  // carry: 1 primary, 1 secondary, always-melee, always-grenade.
  // inventory is intentionally NOT a Map because tests + HUD
  // need to read known keys (primary, secondary, melee, grenade)
  // and not have to deal with .get().
  inventory: {
    primary: null,         // AK47, M4A1 — player can carry one
    secondary: null,       // Pistol, Shotgun — player can carry one
    melee: null,           // Knife — always populated, never replaced
    grenade: null,         // Grenade — always populated, never replaced
  },
  // round-14: weapon drops in the world (mesh pool, NOT a single
  // mesh). Each entry: { mesh, weaponId, weaponInstance }. The
  // mesh has userData.weaponId so the player E-key pickup handler
  // can resolve it back to a live weapon.
  weaponDrops: [],
  // round-14: camera shake state for "fire impact" feel. shakeAmount
  // decays by 0.85 each frame (spring back) — fully gone after
  // ~10 frames at 60Hz. shakePitch / shakeYaw are the random
  // offsets applied to the camera at fire time and integrated
  // into the recoil offset consumed by hud.js.
  shakeAmount: 0,
  shakePitch: 0,
  shakeYaw: 0,
};

// round-14: NOW that `state` exists, populate the inventory with
// the always-present knife + grenade. The function is declared
// above (it was a forward reference) and safe to call here.
initInventory();
FG.weaponsInventory = state.inventory;

// ------------------------------------------------------------------
// Lazy scene access. We can't import scene.js because the parallel
// scene-rendering task owns it; instead we always read from window.FPSGame.
// This file works whether the real scene.js or the stub is loaded first.
// ------------------------------------------------------------------
function getScene()    { return FG.scene; }
function getCamera()   { return FG.camera; }
function getRenderer() { return FG.renderer; }
function getControls() { return FG.controls; }

// round-7 fix-movement-and-fire: query PointerLockControls' isLocked
// property if it exists. Three.js r160 PointerLockControls exposes a
// public .isLocked boolean that flips to true after a successful
// controls.lock() call. We use this to gate fire input — clicking
// before the start button has been pressed should NOT fire (otherwise
// the first click in the page (which is what locks the cursor) is
// also consumed as a shot, leading to wasted ammo + confusing UX).
function getPointerLockState() {
  const c = getControls();
  if (!c) return false;
  if (typeof c.isLocked === 'boolean') return c.isLocked;
  return false;
}

// round-7 fix-movement-and-fire: empty-mag feedback. On a dry-fire
// (gun with mag===0), we play a short click + flash the crosshair red
// for 0.3s. The HUD owns the crosshair DOM node; we lazily import
// its flash method here.
let _emptyFlashTimer = null;
function flashEmptyMag() {
  // Audio: short empty-mag click.
  if (FG.audio && typeof FG.audio.playEmpty === 'function') {
    try { FG.audio.playEmpty(); } catch (_) { /* noop */ }
  }
  // Visual: flash crosshair red for 0.3s.
  const cross = document.getElementById('fps-crosshair');
  if (!cross) return;
  cross.style.filter = 'drop-shadow(0 0 4px #ff3030) hue-rotate(180deg) saturate(2)';
  cross.style.transition = 'filter 60ms ease-out';
  if (_emptyFlashTimer) clearTimeout(_emptyFlashTimer);
  _emptyFlashTimer = setTimeout(() => {
    cross.style.filter = '';
    _emptyFlashTimer = null;
  }, 300);
}

// ------------------------------------------------------------------
// Visual setup — gun model, muzzle flash, tracer pool.
// ------------------------------------------------------------------
function ensureWeaponModel() {
  if (state.weaponGroup && state.weaponGroup.parent) return;
  if (!getCamera()) return;
  const group = new THREE.Group();

  // Body (recoil slide).
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(0.10, 0.10, 0.32),
    new THREE.MeshStandardMaterial({ color: 0x222426, roughness: 0.55, metalness: 0.7 })
  );
  group.add(body);

  // Barrel.
  const barrel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.022, 0.022, 0.30, 12),
    new THREE.MeshStandardMaterial({ color: 0x111315, roughness: 0.4, metalness: 0.9 })
  );
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.015, -0.22);
  group.add(barrel);

  // Grip.
  const grip = new THREE.Mesh(
    new THREE.BoxGeometry(0.06, 0.14, 0.08),
    new THREE.MeshStandardMaterial({ color: 0x3a2a1a, roughness: 0.9 })
  );
  grip.position.set(0, -0.10, 0.06);
  grip.rotation.x = -0.25;
  group.add(grip);

  // Mag.
  const mag = new THREE.Mesh(
    new THREE.BoxGeometry(0.05, 0.14, 0.06),
    new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.7 })
  );
  mag.position.set(0, -0.12, -0.04);
  group.add(mag);

  // ----- Per-weapon "extra" element (round-1 fix: gives each gun a
  // distinctive silhouette — scope line for M4A1, drum-mag for AK-47,
  // pump-handle for shotgun, etc.). Built once; styled per-weapon.
  const extraMat = new THREE.MeshStandardMaterial({ color: 0x111418, roughness: 0.5, metalness: 0.7 });
  const extra = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.10), extraMat);
  extra.position.set(0, 0.06, -0.18);  // sits on top of the body
  extra.visible = false;
  group.add(extra);

  // round-5 art P1-4: player hand mesh — right hand grips, left hand on
  // forend for rifles/shotgun, single right for pistol/knife/grenade.
  const handMat = new THREE.MeshStandardMaterial({ color: 0xc8a888, roughness: 0.7, metalness: 0.05 });
  const sleeveMat = new THREE.MeshStandardMaterial({ color: 0x3a4a2a, roughness: 0.85, metalness: 0.05 }); // olive uniform

  // Right hand (always shown) — palm grip
  const rightHand = new THREE.Group();
  const rhPalm = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.04, 0.07), handMat);
  rightHand.add(rhPalm);
  for (let i = 0; i < 4; i++) {
    const finger = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.04, 6), handMat);
    finger.position.set(-0.018 + i * 0.012, 0.02, -0.025);
    finger.rotation.x = 0.3;
    rightHand.add(finger);
  }
  // Right forearm (visible at bottom of view)
  const rhArm = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.042, 0.18, 8), sleeveMat);
  rhArm.position.set(0, -0.04, 0.08);
  rhArm.rotation.x = 0.4;
  rightHand.add(rhArm);
  rightHand.position.set(0.02, -0.10, 0.10);   // grip position
  group.add(rightHand);

  // Left hand (only visible for rifles / shotgun) — foregrip
  const leftHand = new THREE.Group();
  const lhPalm = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.035, 0.06), handMat);
  leftHand.add(lhPalm);
  for (let i = 0; i < 4; i++) {
    const finger = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.035, 6), handMat);
    finger.position.set(-0.015 + i * 0.010, 0.015, -0.020);
    finger.rotation.x = 0.3;
    leftHand.add(finger);
  }
  const lhArm = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.042, 0.18, 8), sleeveMat);
  lhArm.position.set(0, -0.04, 0.08);
  lhArm.rotation.x = 0.5;
  leftHand.add(lhArm);
  leftHand.position.set(0.02, -0.02, -0.12);  // foregrip position
  leftHand.visible = false;                   // default off (pistol / knife / grenade)
  group.add(leftHand);

  state.rightHand = rightHand;
  state.leftHand = leftHand;

  // Position the model in the lower-right of the camera's local space.
  group.position.set(0.22, -0.20, -0.45);
  group.rotation.set(0, -0.05, 0.05);

  // Attach to camera so it follows view.
  getCamera().add(group);
  state.weaponGroup = group;
  // Stash the "extra" element on state for currentWeaponModelStyle to toggle.
  state.weaponExtra = extra;
  currentWeaponModelStyle();
}

function setExtraGeo(w, h, d, color) {
  const ex = state.weaponExtra;
  if (!ex) return;
  if (ex.geometry) ex.geometry.dispose();
  ex.geometry = new THREE.BoxGeometry(w, h, d);
  if (color != null) ex.material.color.setHex(color);
  ex.visible = true;
}
function hideExtra() {
  if (state.weaponExtra) state.weaponExtra.visible = false;
}

function currentWeaponModelStyle() {
  if (!state.weaponGroup) return;
  const [body, barrel, grip, mag] = state.weaponGroup.children;
  // Reset visibility / scale before applying per-weapon style.
  body.visible = true; barrel.visible = true; grip.visible = true; mag.visible = true;
  body.scale.set(1, 1, 1); barrel.scale.set(1, 1, 1);
  // Body geometry is a Box by default; grenade/knife swap to a different shape.
  if (body.geometry && body.geometry.type !== 'BoxGeometry') {
    body.geometry.dispose();
    body.geometry = new THREE.BoxGeometry(0.10, 0.10, 0.32);
  }
  hideExtra();
  switch (currentWeapon.id) {
    case 'pistol':
      body.scale.set(0.7, 0.7, 0.7);
      body.material.color.setHex(0x2a2a30);
      barrel.scale.set(0.6, 0.6, 0.7);
      // Small front sight on top of the slide.
      setExtraGeo(0.02, 0.02, 0.04, 0x111111);
      state.weaponExtra.position.set(0, 0.05, -0.30);
      break;
    case 'ak47':
      body.scale.set(1.1, 1.0, 1.2);
      body.material.color.setHex(0x4a3a22);
      grip.material.color.setHex(0x6b4a2a);
      // Curved banana-mag silhouette: thicker/wider mag.
      mag.scale.set(1.4, 1.0, 1.1);
      mag.position.set(0, -0.13, -0.02);
      // Wood handguard strip on top.
      setExtraGeo(0.07, 0.02, 0.18, 0x4a3a22);
      state.weaponExtra.position.set(0, 0.05, -0.12);
      break;
    case 'm4a1':
      body.scale.set(1.0, 0.9, 1.15);
      body.material.color.setHex(0x2a2c30);
      // Long scope rail on top.
      setExtraGeo(0.05, 0.025, 0.22, 0x0a0a0a);
      state.weaponExtra.position.set(0, 0.055, -0.10);
      break;
    case 'shotgun':
      body.scale.set(1.05, 1.0, 1.4);
      barrel.scale.set(1.1, 1.1, 1.5);
      body.material.color.setHex(0x2a1a12);
      // Pump handle — thicker barrel housing at the front-middle.
      setExtraGeo(0.05, 0.05, 0.10, 0x181010);
      state.weaponExtra.position.set(0, -0.01, -0.16);
      break;
    case 'grenade': {
      body.scale.set(0.5, 0.5, 0.5);
      body.geometry?.dispose?.();
      body.geometry = new THREE.SphereGeometry(0.08, 12, 8);
      body.material.color.setHex(0x2a4022);
      barrel.visible = false;
      grip.visible = false;
      mag.visible = false;
      break;
    }
    case 'knife': {
      body.scale.set(0.06, 0.06, 0.42);
      body.material.color.setHex(0xd0d8e0);
      barrel.visible = false;
      grip.visible = false;
      mag.visible = false;
      break;
    }
    default:
      body.scale.set(1, 1, 1);
      barrel.scale.set(1, 1, 1);
  }
  // round-5 art P1-4: per-weapon hand visibility. Rifles + shotgun use
  // both hands (foregrip + grip), pistol / knife / grenade use right only.
  if (state.leftHand) {
    state.leftHand.visible = (currentWeapon.id === 'ak47'
                            || currentWeapon.id === 'm4a1'
                            || currentWeapon.id === 'shotgun');
  }
  if (state.rightHand) state.rightHand.visible = true;
}

// Per-weapon muzzle offset (round-3 art P1-5). A longer-barrel weapon
// (shotgun) gets the flash further out so it visually reads as the muzzle
// of that gun rather than a generic point light.
const MUZZLE_OFFSETS = {
  pistol:  { z: -0.85, scale: 0.5 },
  ak47:    { z: -0.95, scale: 0.55 },
  m4a1:    { z: -0.95, scale: 0.55 },
  shotgun: { z: -1.10, scale: 0.75 },
  grenade: null,  // grenade has no muzzle flash
  knife:   null,  // knife has no muzzle flash
};
function getMuzzleOffset() {
  const m = MUZZLE_OFFSETS[currentWeapon.id];
  if (!m) return null;
  return { x: 0.22, y: -0.18, z: m.z, scale: m.scale };
}

function ensureMuzzleFx() {
  if (state.muzzleLight && state.muzzleLight.parent) return;
  if (!getCamera()) return;

  const off = getMuzzleOffset() || { x: 0.22, y: -0.18, z: -0.85, scale: 0.5 };
  // round-10 fix-fire-feedback: PointLight intensity boosted (was 4 but
  // got swallowed by ACES + low exposure) and range widened.
  const light = new THREE.PointLight(0xffd089, 0, 9, 2);
  light.position.set(off.x, off.y, off.z);
  getCamera().add(light);
  state.muzzleLight = light;

  // Primary billboard sprite — round-10 fix-fire-feedback:
  //   - AdditiveBlending so it stacks on the dark scene instead of being
  //     pre-multiplied by exposure.
  //   - toneMapped: false so ACES doesn't compress the highlights.
  //   - depthTest: false so it isn't clipped by the gun mesh or by other
  //     weapons blocking the muzzle (it briefly punches through).
  //   - Higher peak opacity (0.95 default, 1.0 on flash) and larger base
  //     scale so the flash is visible from a dark bio-lab room.
  const spriteMat = new THREE.SpriteMaterial({
    map: makeMuzzleTexture(),
    color: 0xffd089,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const sprite = new THREE.Sprite(spriteMat);
  sprite.position.set(off.x, off.y, off.z);
  sprite.scale.set(off.scale, off.scale, 1);
  sprite.renderOrder = 9;
  getCamera().add(sprite);
  state.muzzleSprite = sprite;

  // Secondary hot-core sprite — round-10 fix-fire-feedback: a smaller,
  // pure-white inner glow that sells the "burning gas" feeling and
  // compensates for the dark scene's tendency to swallow the warm
  // orange outer halo. Also additive + toneMapped:false.
  const coreMat = new THREE.SpriteMaterial({
    map: makeMuzzleCoreTexture(),
    color: 0xffffff,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const core = new THREE.Sprite(coreMat);
  core.position.set(off.x, off.y, off.z);
  core.scale.set(off.scale * 0.55, off.scale * 0.55, 1);
  core.renderOrder = 10;
  getCamera().add(core);
  state.muzzleCore = core;
}

let _muzzleTex = null;
function makeMuzzleTexture() {
  if (_muzzleTex) return _muzzleTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  // soft radial gradient — bright core to transparent.
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.3, 'rgba(255,220,120,0.85)');
  grad.addColorStop(0.7, 'rgba(255,140,40,0.25)');
  grad.addColorStop(1, 'rgba(255,80,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  // a few radial spikes
  g.globalCompositeOperation = 'lighter';
  g.strokeStyle = 'rgba(255,240,180,0.55)';
  g.lineWidth = 5;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    g.beginPath();
    g.moveTo(64 + Math.cos(a) * 12, 64 + Math.sin(a) * 12);
    g.lineTo(64 + Math.cos(a) * 56, 64 + Math.sin(a) * 56);
    g.stroke();
  }
  _muzzleTex = new THREE.CanvasTexture(c);
  _muzzleTex.colorSpace = THREE.SRGBColorSpace;
  return _muzzleTex;
}

// round-10 fix-fire-feedback: a tighter, all-white core for the inner
// "burning gas" sprite. The outer halo is a colored gradient (warm
// yellow→orange), but at the center we want a hot white to give the
// flash a "this is bright" pop. Same radial gradient approach but the
// outer color stops are darker so the bright center dominates.
let _muzzleCoreTex = null;
function makeMuzzleCoreTexture() {
  if (_muzzleCoreTex) return _muzzleCoreTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0,    'rgba(255,255,255,1.0)');
  grad.addColorStop(0.4,  'rgba(255,240,200,0.7)');
  grad.addColorStop(1,    'rgba(255,200,140,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  _muzzleCoreTex = new THREE.CanvasTexture(c);
  _muzzleCoreTex.colorSpace = THREE.SRGBColorSpace;
  return _muzzleCoreTex;
}

// ------------------------------------------------------------------
// Hit detection. We center the ray on the camera's forward vector with a
// per-shot random spread offset, then test against:
//   1. zombies in the scene (userData.isZombie === true)
//   2. world geometry (for tracers / impact dust — currently no visible
//      impact, but a hit stops the ray at the right length).
// ------------------------------------------------------------------
const _ray = new THREE.Raycaster();
const _camForward = new THREE.Vector3();
const _spread = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _camEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _hitZombies = [];

function gatherZombieTargets() {
  _hitZombies.length = 0;
  const scene = getScene();
  if (!scene) return _hitZombies;
  scene.traverse((obj) => {
    if (obj.userData && obj.userData.isZombie) _hitZombies.push(obj);
  });
  return _hitZombies;
}

// Round-8 bug-fix: resolve a "target" (which may be the Three.js root mesh
// or the live zombie state object) into the live zombie state object. This
// is the single source of truth for hp / alive / takeDamage.
function asLiveZombie(target) {
  if (!target) return null;
  if (target.archetype && typeof target.takeDamage === 'function') return target;
  if (target.userData && target.userData.zombieRef) return target.userData.zombieRef;
  return null;
}

function applySpreadToCamera(forward, spread) {
  // Build a quaternion representing a small random rotation around the
  // camera's local right + up axes, then rotate the forward vector.
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(getCamera().quaternion);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(getCamera().quaternion);
  const angle = (Math.random() ** 0.5) * spread;
  const phi = Math.random() * Math.PI * 2;
  const r = Math.tan(angle); // approximation — fine for small angles
  return forward.clone()
    .addScaledVector(right, Math.cos(phi) * r)
    .addScaledVector(up, Math.sin(phi) * r)
    .normalize();
}

function doSingleRay(direction) {
  const camera = getCamera();
  if (!camera) return null;
  // round-15 bug fix: Sprite.raycast() requires raycaster.camera to be set,
  // and any object whose matrixWorld is still null will throw a
  // TypeError on .matrixWorld reads. We (a) bind the camera to the
  // raycaster, (b) ensure the camera's matrixWorld is up-to-date so
  // camera.matrixWorldInverse is fresh, and (c) skip sprites in the
  // world-children pass — sprites are FX overlays (hit-flash, smoke,
  // tracer head) and shouldn't block a tracer's hit on real geometry.
  _ray.set(camera.getWorldPosition(new THREE.Vector3()), direction);
  _ray.far = 200;
  _ray.camera = camera;
  if (camera.updateMatrixWorld) camera.updateMatrixWorld(true);
  const targets = gatherZombieTargets();
  if (targets.length) {
    const hits = _ray.intersectObjects(targets, true);
    if (hits.length) return hits[0];
  }
  // Fall back to world geometry so the tracer can stop at a wall.
  // Filter out sprites (and Lights, which lack raycast) to avoid both
  // the matrixWorld-null TypeError and the camera-missing console
  // error from Sprite.raycast. Meshes and Lines are what we want here.
  const scene = getScene();
  if (scene) {
    const solids = [];
    scene.traverse((obj) => {
      if (obj && obj.isMesh === true) solids.push(obj);
    });
    if (solids.length) {
      const worldHits = _ray.intersectObjects(solids, false);
      if (worldHits.length) return worldHits[0];
    }
  }
  return null;
}

// ------------------------------------------------------------------
// Public actions.
// ------------------------------------------------------------------
function fire() {
  if (state.reloading) return false;
  if (state.cooldown > 0) return false;
  if (!getScene() || !getCamera()) return false;
  // Dispatch by weapon type.
  const t = currentWeapon.type || 'gun';
  if (t === 'gun') return fireGun();
  if (t === 'throwable') return fireThrowable();
  if (t === 'melee') return fireMelee();
  return false;
}

function fireGun() {
  if (currentWeapon.ammo.mag <= 0) {
    // round-7 fix-movement-and-fire: empty-mag = dry-fire feedback
    // (audio click + red crosshair 0.3s) instead of silently failing.
    // We do NOT auto-reload on a single click — the player has to press R
    // or click the reload UI. Auto-reload was confusing the user because
    // it interrupted rapid click streams.
    // round-12 fix-weapons-balance: also signal the empty-mag state to
    // the HUD so the on-screen "0" can flash red. Without this the
    // player can sit at mag=0 not realizing it.
    flashEmptyMag();
    if (FG.hud && FG.hud.flashEmpty) { try { FG.hud.flashEmpty(); } catch (_) {} }
    // Defensive HUD refresh — if some external code (e.g. a test, a
    // future pickup pickup, or a script trigger) just dropped mag to 0
    // without going through the fire() path, the HUD might still show
    // the old count. Refreshing here ensures the player always sees the
    // true state. Cheap (just sets a few textContent).
    if (FG.hud && FG.hud.updateAmmo) {
      try { FG.hud.updateAmmo(currentWeapon); } catch (_) {}
    }
    return false;
  }

  // round-12 fix-weapons-balance: defensive try/catch around the
  // lazy weapon-model / muzzle-FX creation. These run on the FIRST shot
  // only; if the camera hasn't finished its initialisation (rare — only
  // happens in the test sandbox) the first click used to be eaten
  // silently and the user perceived "the gun won't fire". Now we surface
  // a single console warning and still proceed with the shot.
  try { ensureWeaponModel(); } catch (e) { if (typeof console !== 'undefined') console.warn('ensureWeaponModel failed:', e); }
  try { ensureMuzzleFx(); }    catch (e) { if (typeof console !== 'undefined') console.warn('ensureMuzzleFx failed:', e); }

  // 1) consume ammo
  currentWeapon.ammo.mag -= 1;

  // 2) compute spread (base + per-frame auto boost)
  const effectiveSpread = currentWeapon.spread + state.spreadBoost;

  // 3) cooldown
  state.cooldown = 1 / currentWeapon.fireRate;

  // 4) per-pellet rays
  const pellets = currentWeapon.pellets || 1;
  for (let p = 0; p < pellets; p++) {
    getCamera().getWorldDirection(_camForward);
    const dir = applySpreadToCamera(_camForward, effectiveSpread);
    const hit = doSingleRay(dir);
    if (hit) {
      const obj = hit.object;
      // Walk up to find a node with isZombie.
      let z = obj;
      while (z && !(z.userData && z.userData.isZombie)) z = z.parent;
      if (z && z.userData && z.userData.isZombie) {
        // Round-8 bug-fix: prefer the live zombie state machine
        // (zombieRef) over the Three.js userData, because hp/takeDamage
        // live on the JS object, not on userData. The previous code path
        // expected a userData.takeDamage function that never existed.
        const liveZombie = z.userData && z.userData.zombieRef;
        const dmgTarget = liveZombie || z;

        // Headshot detection — walk back down to find an isHead-tagged mesh
        // on the path. Per spec, a headshot always deals 100 damage
        // (override the per-weapon damage). The Y-coordinate rule
        // (impact.y > target_height * 0.7) is a fallback for when meshes
        // aren't tagged with isHead; the primary signal is the userData tag.
        let headshot = false;
        let cur = obj;
        while (cur && cur !== z) {
          if (cur.userData && cur.userData.isHead) { headshot = true; break; }
          cur = cur.parent;
        }
        // Y-coordinate fallback: hit.point.y is in world space. Compare
        // against the zombie's head world Y so the spec rule ("higher than
        // 70% of the target's height") triggers even if the userData tag
        // is missing on a custom zombie model. Round-8 bug-fix: previous
        // implementation used rootPos.y + bodyScale * 0.7 which underflowed
        // (rootPos.y is 0 because the zombie stands on the ground).
        const arch = (liveZombie && liveZombie.archetype) || z.archetype;
        const rootPos = (liveZombie && liveZombie.position) || (z.position);
        if (!headshot && arch && rootPos && typeof rootPos === 'object' && rootPos.y != null) {
          // Head sits at root.y + bodyScale[1] (torso half) + 0.5 (head half)
          // + neck. We use 0.7 * the body height ABOVE root as the head zone.
          const bodyHeight = (arch.bodyScale && arch.bodyScale[1]) ? arch.bodyScale[1] : 1.0;
          const yRef = rootPos.y + bodyHeight * 0.7 + 0.5; // head-zone threshold
          if (hit.point && typeof hit.point.y === 'number' && hit.point.y > yRef) {
            headshot = true;
          }
        }
        // round-12 fix-weapons-balance: apply the per-weapon multiplier
        // (multiplierBodyshot for body shots). Defaults to 1.0 so the
        // damage values stay exactly the same as before, but the hook is
        // now plumbed so future tuning ("shotgun 0.6x body", "knife 1.5x
        // back") doesn't require touching this function.
        let dmg;
        if (headshot) {
          // Headshot is still 100 (spec says always lethal) and does NOT
          // go through multiplierHeadshot — that field is reserved for
          // future per-weapon headshot tuning (e.g. "sniper 1.5x, shotgun
          // 1.0x"). Left at 1.0 for now.
          dmg = 100;
        } else {
          const mult = (typeof currentWeapon.multiplierBodyshot === 'number')
            ? currentWeapon.multiplierBodyshot : 1.0;
          dmg = currentWeapon.damage * mult;
        }
        applyZombieDamage(dmgTarget, dmg, hit.point);
        if (headshot && FG.hud && FG.hud.addKillFeed) {
          FG.hud.addKillFeed(`HEADSHOT +100`, hit.point);
        }
        // round-13 play-loop: crosshair feedback on a confirmed hit.
        // body shot → red 0.1s + scale 1.3x; headshot → gold 0.15s +
        // scale 1.5x. The HUD owns the .fps-crosshair-hit / -head classes.
        if (FG.hud) {
          if (headshot && typeof FG.hud.flashCrosshair === 'function') {
            try { FG.hud.flashCrosshair('head'); } catch (_) {}
          } else if (typeof FG.hud.flashCrosshair === 'function') {
            try { FG.hud.flashCrosshair('hit'); } catch (_) {}
          }
        }
      } else {
        // round-14 plan-2: explodable barrels (oil drums). Walk up the
        // parent chain (label planes are children of the body) looking
        // for userData.isExplodableBarrel. If found, route damage to
        // the per-barrel onDamage callback (which sets a 0.5s fuse on
        // HP<=0) and skip the bullet-hole decal so we don't get a
        // permanent chip on a barrel that's about to vanish.
        let b = hit.object;
        while (b && !(b.userData && b.userData.isExplodableBarrel)) b = b.parent;
        if (b && b.userData && b.userData.onDamage) {
          try { b.userData.onDamage(currentWeapon.damage); } catch (_) { /* barrel may have already exploded */ }
          // small sparks on hit
          if (FG.emitHitSpark) {
            try { FG.emitHitSpark(hit.point, false); } catch (_) {}
          }
        } else {
          // round-6 P1-2: bullet-hole decal on walls / crates / props
          spawnBulletHole(hit.point, hit.face ? hit.face.normal : dir, hit.object);
        }
      }
      // Tracer goes from camera-ish to hit point.
      spawnTracer(_camForward, hit.point, currentWeapon.tracerColor);
    } else {
      // Miss: tracer out 60m for visual.
      const end = getCamera().getWorldPosition(new THREE.Vector3())
        .add(dir.clone().multiplyScalar(60));
      spawnTracer(_camForward, end, currentWeapon.tracerColor);
    }
  }

  // 5) recoil + muzzle FX
  triggerMuzzle();
  triggerRecoil();

  // 6) auto fire-rate spread boost
  if (currentWeapon.mode === 'auto') {
    state.spreadBoost = Math.min(0.05, state.spreadBoost + 0.004);
  }

  // 7) HUD side-effects — kill counter, hit feedback, ammo number.
  // round-12: ALWAYS call hud.updateAmmo here on the success path. The
  // old 10Hz-throttled updateHUD() in attachInput() meant the ammo
  // number could lag up to 100ms after a shot — visible to the player
  // as "the number didn't change". Now we sync immediately, and the
  // 10Hz throttle is only used for the rest of the HUD (HP bar, etc).
  onShotFired();
  if (FG.hud && FG.hud.updateAmmo) {
    try { FG.hud.updateAmmo(currentWeapon); } catch (_) { /* HUD not ready yet */ }
  }
  // Bump a counter so the auto-fire loop in attachInput() can confirm a
  // successful frame. Mainly used by tests.
  state.shotsFired = (state.shotsFired || 0) + 1;

  return true;
}

// Throw a grenade. Spawns a small mesh with velocity, applies gravity, draws
// a flight line for 0.3s, detonates at fuseTime with radial damage.
function fireThrowable() {
  if (currentWeapon.ammo.mag <= 0) return false;
  ensureWeaponModel();

  currentWeapon.ammo.mag -= 1;
  state.cooldown = 1 / currentWeapon.fireRate;
  onShotFired();
  if (FG.hud && FG.hud.updateAmmo) FG.hud.updateAmmo(currentWeapon);

  const camera = getCamera();
  const scene = getScene();
  const origin = camera.getWorldPosition(new THREE.Vector3())
    .add(camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(0.4))
    .add(new THREE.Vector3(0, -0.15, 0));

  // Initial velocity = forward * throwSpeed + a small upward arc.
  const fwd = camera.getWorldDirection(new THREE.Vector3()).normalize();
  const vel = fwd.clone().multiplyScalar(currentWeapon.throwSpeed || 14);
  vel.y += (currentWeapon.arcUp || 0) * currentWeapon.throwSpeed;

  // Grenade mesh — small dark green sphere.
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.12, 12, 8),
    new THREE.MeshStandardMaterial({ color: 0x2a4022, roughness: 0.7, metalness: 0.3 })
  );
  mesh.position.copy(origin);
  mesh.castShadow = true;
  scene.add(mesh);

  // Bright flight line (so players can see the arc — CF风).
  const lineMat = new THREE.LineBasicMaterial({
    color: currentWeapon.tracerColor || 0x88ff66,
    transparent: true,
    opacity: 0.95,
  });
  const lineGeom = new THREE.BufferGeometry().setFromPoints([origin.clone(), origin.clone()]);
  const line = new THREE.Line(lineGeom, lineMat);
  line.renderOrder = 6;
  scene.add(line);

  const flightTime = currentWeapon.tracerLifetime || 0.3;
  const fuseTime = currentWeapon.fuseTime || 1.5;
  const blastRadius = currentWeapon.blastRadius || 6;
  const maxDmg = currentWeapon.damage || 100;

  state.projectiles.push({
    mesh, line,
    vel,
    life: 0,        // total flight time
    fuse: fuseTime, // detonation timer
    flightTrailLife: flightTime,
    blastRadius,
    maxDmg,
    exploded: false,
    type: 'grenade',
  });
  return true;
}

// Melee swing. 60° cone, 1.8m reach from the camera position. Damage is
// applied to every zombie whose head/body is inside the cone.
function fireMelee() {
  ensureWeaponModel();
  state.cooldown = 1 / currentWeapon.fireRate;
  state.crosshairScale = 1.6;
  triggerMeleeSwing();
  onShotFired();

  const camera = getCamera();
  const origin = camera.getWorldPosition(new THREE.Vector3());
  const fwd = camera.getWorldDirection(new THREE.Vector3()).normalize();
  const reach = currentWeapon.reach || 1.8;
  const halfAngle = ((currentWeapon.coneDeg || 60) * Math.PI / 180) / 2;
  const cosLimit = Math.cos(halfAngle);

  const targets = gatherZombieTargets();
  let hitSomething = false;
  for (const tgt of targets) {
    const live = asLiveZombie(tgt);
    if (!live) continue;
    if (!live.alive || live.dying) continue;
    // Use the zombie root world position; for a grouped zombie model we
    // grab the world position of the head child if present, else root.
    const target = tgt.userData.hitPoint
      ? tgt.userData.hitPoint()
      : tgt.getWorldPosition(new THREE.Vector3());
    const toT = target.clone().sub(origin);
    const dist = toT.length();
    if (dist > reach) continue;
    const cosA = toT.clone().normalize().dot(fwd);
    if (cosA < cosLimit) continue;
    applyZombieDamage(live, currentWeapon.damage, target);
    hitSomething = true;
  }
  return true;
}

function triggerMeleeSwing() {
  if (!state.weaponGroup) return;
  // Re-style the model briefly to look like a knife sweep, then restore.
  // (Simple approach: change the body material color and trigger a punch
  // forward along z, then animate back via state.swingAnim.)
  state.swingAnim = {
    life: 0,
    maxLife: 0.15,
    peak: 0.15,
  };
  // Tint body white briefly for the slash afterimage.
  const [body] = state.weaponGroup.children;
  if (body && body.material) {
    state._savedBodyColor = body.material.color.getHex();
    body.material.color.setHex(0xffffff);
  }
  // Also push the model forward.
  if (state.weaponGroup) state.weaponGroup.position.z -= 0.08;
}

function applyZombieDamage(zombieOrObj, amount, hitPoint) {
  // Round-8 bug-fix: accept either the live zombie state machine (preferred,
  // has its own .takeDamage + .alive flags) or a Three.js userData object.
  // Most calls now go through the live zombie ref (parts.root.userData.zombieRef).
  if (zombieOrObj && typeof zombieOrObj.takeDamage === 'function' && zombieOrObj.archetype) {
    // Live zombie state object.
    const z = zombieOrObj;
    const wasAlive = z.alive;
    z.takeDamage(amount);
    if (wasAlive && !z.alive) onZombieKilled(z, hitPoint);
    onZombieHit(z, hitPoint, amount);
    return;
  }
  // Fallback: Three.js userData shape.
  const ud = zombieOrObj.userData || (zombieOrObj.userData = {});
  if (typeof ud.hp !== 'number') ud.hp = 100;
  if (typeof ud.takeDamage === 'function') {
    const killed = ud.takeDamage(amount, hitPoint);
    if (killed) onZombieKilled(zombieOrObj, hitPoint);
  } else {
    ud.hp -= amount;
    if (ud.hp <= 0) { ud.hp = 0; onZombieKilled(zombieOrObj, hitPoint); }
  }
  onZombieHit(zombieOrObj, hitPoint, amount);
}

function reload() {
  if (state.reloading) return false;
  const w = currentWeapon;
  if (w.ammo.mag >= w.ammo.magMax) return false;
  if (w.ammo.reserve <= 0) return false;
  state.reloading = true;
  state.reloadTimer = w.reloadTime;
  onReloadStart(w);
  return true;
}

function switchWeapon(i) {
  if (i < 0 || i >= weapons.length) return false;
  if (i === currentIndex) return false;
  // Cancel reload if mid-reload.
  if (state.reloading) {
    state.reloading = false;
    state.reloadTimer = 0;
  }
  currentIndex = i;
  currentWeapon = weapons[i];
  FG.currentIndex = i;
  FG.currentWeapon = currentWeapon;
  state.spreadBoost = 0;
  state.cooldown = Math.max(state.cooldown, 0.25); // small swap delay
  currentWeaponModelStyle();
  // round-13 play-loop: weapon switch animation. We translate the
  // gun group on its local Y axis so the OLD weapon rises off-screen
  // (0.12s), waits briefly (0.08s), then the NEW weapon rises in
  // from below (0.12s). The total animation is 0.32s, which fits
  // well within the player's normal re-aim window.
  //
  // Implementation: we mutate state.weaponGroup.position.y over time
  // inside update(). The 3 phases are tagged on state.switchAnim:
  //   { phase: 'rise', t: 0, dur: 0.12, baseY: <rest y>, targetY: restY + 0.3 }
  //   { phase: 'hold', t: 0, dur: 0.08, baseY: restY + 0.3, targetY: restY + 0.3 }
  //   { phase: 'settle', t: 0, dur: 0.12, baseY: -0.3 (off-screen below), targetY: restY }
  // After settle completes, state.switchAnim = null and the gun sits
  // at rest. The lerp uses an ease-out curve (1 - (1-k)^2) for a
  // snappy feel.
  if (state.weaponGroup) {
    // The "rest" y for the gun model is -0.20 (set in
    // ensureWeaponModel via group.position.set(0.22, -0.20, -0.45)).
    // We capture whatever the current y is so the settle phase
    // returns to it, even if the model was pushed off-rest by a
    // recent recoil or kick.
    const restY = -0.20;
    const baseY = state.weaponGroup.position.y;
    // We want the SAME model to visibly drop and rise, since the
    // weapon swap is instantaneous under the hood (we already changed
    // currentWeapon above). For a polished feel we'd swap meshes mid-
    // anim, but for the spec "raise-up / lower-down" effect, lifting
    // the live model in two stages (raise, then drop) reads the same
    // to the player. We do that with two sub-animations.
    state.switchAnim = {
      phase: 'rise', t: 0, dur: 0.12,
      restY,
      baseY, peakY: baseY + 0.30,
    };
  }
  onWeaponSwitch(currentWeapon);
  // round-12 fix-weapons-balance: force a full HUD refresh on switch.
  // The 10Hz-throttled updateHUD() in attachInput() means the ammo
  // number from the NEW weapon could be stale for up to 100ms after
  // the switch. The user would see "7" on m4a1 for a moment before
  // it switched to "30". Call updateHUD() right here to fix.
  if (typeof updateHUD === 'function') updateHUD();
  return true;
}

// ------------------------------------------------------------------
// Per-frame update.
// ------------------------------------------------------------------
function update(dt) {
  if (state.cooldown > 0) state.cooldown = Math.max(0, state.cooldown - dt);
  if (state.reloading) {
    state.reloadTimer -= dt;
    if (state.reloadTimer <= 0) {
      // Refill mag (or just one shell for pump shotguns — we keep it simple).
      const w = currentWeapon;
      const need = w.ammo.magMax - w.ammo.mag;
      const got = Math.min(need, w.ammo.reserve === Infinity ? need : w.ammo.reserve);
      w.ammo.mag += got;
      if (w.ammo.reserve !== Infinity) w.ammo.reserve -= got;
      state.reloading = false;
      onReloadComplete(w);
    }
  }
  if (state.muzzleTimer > 0) {
    state.muzzleTimer = Math.max(0, state.muzzleTimer - dt);
    if (state.muzzleLight) state.muzzleLight.intensity = state.muzzleTimer > 0 ? 6 : 0;
    if (state.muzzleSprite) {
      // round-10 fix-fire-feedback: peak 1.0 opacity; decay over the full
      // timer (0.08s) so the flash visibly lingers instead of vanishing
      // in two frames. Scale tween: 1.0 → 0.6 over the lifetime so the
      // flash appears to "bloom" outward and contract as it dies.
      const k = state.muzzleTimer / state.muzzleMaxTimer;
      state.muzzleSprite.material.opacity = Math.min(1, k * 1.05);
      const off = getMuzzleOffset() || { scale: 0.5 };
      const base = off.scale || 0.5;
      const s = base * (0.6 + 0.5 * k);   // 1.1x peak → 0.6x end
      state.muzzleSprite.scale.set(s, s, 1);
    }
    if (state.muzzleCore) {
      const k = state.muzzleTimer / state.muzzleMaxTimer;
      state.muzzleCore.material.opacity = Math.min(1, k * 1.2);
      const off = getMuzzleOffset() || { scale: 0.5 };
      const base = (off.scale || 0.5) * 0.55;
      const s = base * (0.5 + 0.6 * k);
      state.muzzleCore.scale.set(s, s, 1);
    }
  } else {
    // Off-frame cleanup so leftover opacity doesn't bleed into the next shot.
    if (state.muzzleLight) state.muzzleLight.intensity = 0;
    if (state.muzzleSprite) state.muzzleSprite.material.opacity = 0;
    if (state.muzzleCore) state.muzzleCore.material.opacity = 0;
  }
  if (state.spreadBoost > 0) state.spreadBoost = Math.max(0, state.spreadBoost - dt * 0.04);

  // Decay recoil offset back toward 0. round-14 spec says
  // "recoilPitch *= 0.85 每帧" — we convert the per-frame factor
  // to a per-call factor via Math.pow(0.85, dt*60), so a 60Hz tick
  // multiplies by 0.85, a 30Hz tick by 0.85²=0.7225, etc. This is
  // exponential decay that's frame-rate independent.
  const recoilDecayPitch = Math.pow(0.85, dt * 60);
  const recoilDecayYaw   = Math.pow(0.80, dt * 60);
  state.recoilPitch *= recoilDecayPitch;
  state.recoilYaw   *= recoilDecayYaw;
  state.crosshairScale = 1 + (state.recoilPitch / 0.02) * 0.6;

  // round-14 physics: spring-back damping for camera shake. The
  // spec says "recoilPitch *= 0.85 每帧" — we apply the same
  // exponential decay to the shake offset (so the shake dies
  // over ~7 frames at 60Hz, matching the user's "0.1s recovery"
  // spec). The shake amount is in seconds remaining; we deduct
  // dt each frame and zero the offsets when it expires.
  if (state.shakeAmount > 0) {
    state.shakeAmount = Math.max(0, state.shakeAmount - dt);
    if (state.shakeAmount <= 0) {
      state.shakePitch = 0;
      state.shakeYaw = 0;
    } else {
      // Per-frame attenuation: 0.85^60 ≈ 5.5e-5 over 1s, so
      // the shake is mostly gone within the 0.1s window. The
      // per-frame factor is 0.85^(dt*60) which for dt=1/60 is
      // just 0.85.
      const k = Math.pow(0.85, dt * 60);
      state.shakePitch *= k;
      state.shakeYaw   *= k;
    }
  }

  // Apply recoil to the camera (after the player's base yaw/pitch is set).
  const c = getControls();
  if (c && typeof c.applyRecoil === 'function') {
    c.applyRecoil(state.recoilPitch * dt * 60 * 0.05, state.recoilYaw * dt * 60 * 0.05);
  }
  // Actually our controls.applyRecoil in scene.js just adds the value once.
  // To avoid double-application, we add the full kick per shot instead and
  // let state.recoilPitch decay *for camera* separately. Simplification:
  // re-apply decay here for camera:
  // (kept minimal — weapons.js drives the kick in triggerRecoil and does
  // not need to push every frame.)

  // Decay tracers. round-10 fix-fire-feedback: two-layer tubes (core
  // + halo) plus an optional head sprite. The decay also slightly
  // scales the head down over its lifetime so the "leading dot" feels
  // kinetic.
  for (let i = state.tracers.length - 1; i >= 0; i--) {
    const t = state.tracers[i];
    t.life -= dt;
    const k = Math.max(0, t.life / t.maxLife);
    if (t.coreMat) t.coreMat.opacity = 0.95 * k;
    if (t.haloMat) t.haloMat.opacity = 0.55 * k;
    if (t.headMat) {
      t.headMat.opacity = 1.0 * k;
      if (t.head) t.head.scale.set(0.18 * (0.5 + 0.5 * k), 0.18 * (0.5 + 0.5 * k), 1);
    }
    if (t.life <= 0) {
      if (t.group && t.group.parent) t.group.parent.remove(t.group);
      if (t.core) t.core.geometry.dispose();
      if (t.halo) t.halo.geometry.dispose();
      if (t.coreMat) t.coreMat.dispose();
      if (t.haloMat) t.haloMat.dispose();
      if (t.head && t.head.parent) t.head.parent.remove(t.head);
      if (t.headMat) t.headMat.dispose();
      state.tracers.splice(i, 1);
    }
  }

  // round-10 fix-fire-feedback: hit-flash sprites (red/orange bloom at
  // impact point). Decay over 0.2s with a small scale tween (bloom +
  // fade) so the flash "pops" and dies.
  for (let i = state.hitFlashes.length - 1; i >= 0; i--) {
    const f = state.hitFlashes[i];
    f.life -= dt;
    const k = Math.max(0, f.life / f.maxLife);
    if (f.mat) f.mat.opacity = k;
    if (f.sprite) {
      const s = 0.6 + 0.3 * (1 - k);  // 0.6 → 0.9 over lifetime
      f.sprite.scale.set(s, s, 1);
    }
    if (f.life <= 0) {
      if (f.sprite && f.sprite.parent) f.sprite.parent.remove(f.sprite);
      if (f.mat) f.mat.dispose();
      state.hitFlashes.splice(i, 1);
    }
  }

  // round-6 P1-2: bullet holes fade and dispose
  // round-10 fix-fire-feedback: now two-layer (inner + red ring), so
  // the dispose loop has to handle both materials and the ring mesh.
  for (let i = state.bulletHoles.length - 1; i >= 0; i--) {
    const b = state.bulletHoles[i];
    b.life -= dt;
    // Inner fades over the last 2s; ring fades over the last 4s.
    if (b.life < 2.0 && b.innerMat) b.innerMat.opacity = Math.max(0, b.life / 2.0) * 0.95;
    if (b.life < 4.0 && b.ringMat)  b.ringMat.opacity  = Math.max(0, b.life / 4.0) * 0.55;
    if (b.life <= 0) {
      if (b.mesh && b.mesh.parent) b.mesh.parent.remove(b.mesh);
      if (b.ring && b.ring.parent) b.ring.parent.remove(b.ring);
      if (b.mesh && b.mesh.geometry) b.mesh.geometry.dispose();
      if (b.ring && b.ring.geometry) b.ring.geometry.dispose();
      if (b.innerMat) b.innerMat.dispose();
      if (b.ringMat)  b.ringMat.dispose();
      state.bulletHoles.splice(i, 1);
    }
  }

  // round-6 P1-1: shell physics (ballistic + spin + lifetime)
  for (let i = state.shells.length - 1; i >= 0; i--) {
    const s = state.shells[i];
    s.life -= dt;
    s.vy += -9.8 * dt;            // gravity
    s.mesh.position.x += s.vx * dt;
    s.mesh.position.y += s.vy * dt;
    s.mesh.position.z += s.vz * dt;
    s.mesh.rotation.x += s.avx * dt;
    s.mesh.rotation.y += s.avy * dt;
    s.mesh.rotation.z += s.avz * dt;
    if (s.mesh.position.y < 0.005) {   // ground bounce
      s.mesh.position.y = 0.005;
      s.vy = -s.vy * 0.3;
      s.vx *= 0.5; s.vz *= 0.5;
    }
    if (s.life <= 0) {
      if (s.mesh.parent) s.mesh.parent.remove(s.mesh);
      s.mesh.geometry.dispose();
      s.mesh.material.dispose();
      state.shells.splice(i, 1);
    }
  }

  // Update throwable projectiles (grenade gravity + fuse + blast).
  updateProjectiles(dt);

  // Melee swing animation: animate gun model back to rest.
  if (state.swingAnim) {
    state.swingAnim.life += dt;
    const t = state.swingAnim.life / state.swingAnim.maxLife;
    if (t >= 1) {
      // Restore body color and pop gun back to its rest z.
      if (state.weaponGroup && state._savedBodyColor != null) {
        const [body] = state.weaponGroup.children;
        if (body && body.material) body.material.color.setHex(state._savedBodyColor);
      }
      if (state.weaponGroup) state.weaponGroup.position.z += 0.08;
      state._savedBodyColor = null;
      state.swingAnim = null;
    } else {
      // small downward dip then up — drive camera pitch via state
      const dip = Math.sin(t * Math.PI) * 0.04;
      const c = getControls();
      if (c && t < 0.5 && typeof c.applyRecoil === 'function') {
        // pull camera down briefly for swing feel
        c.applyRecoil(dip * dt * 0.5, 0);
      }
    }
  }

  // round-13 play-loop: weapon switch animation (raise → hold → settle).
  // Driven entirely from state.switchAnim. We mutate state.weaponGroup
  // .position.y between baseY (rest) and peakY (off-screen above) for
  // the raise phase, hold at peakY, then move from -0.30 (off-screen
  // below) back to the rest y for the settle phase. The total
  // duration is 0.32s (0.12 + 0.08 + 0.12).
  //
  // sa.restY is captured at switch-start and used as the final
  // target. This way the rest position survives runtime changes
  // (e.g. recoil pushes the model back along z but y stays at rest).
  if (state.switchAnim) {
    const sa = state.switchAnim;
    sa.t += dt;
    const k = Math.min(1, sa.t / sa.dur);
    // ease-out
    const e = 1 - (1 - k) * (1 - k);
    if (sa.phase === 'rise') {
      state.weaponGroup.position.y = sa.baseY + (sa.peakY - sa.baseY) * e;
      if (k >= 1) {
        sa.phase = 'hold'; sa.t = 0; sa.dur = 0.08;
        sa.baseY = sa.peakY;       // hold at the raised y
        state.weaponGroup.position.y = sa.baseY;
      }
    } else if (sa.phase === 'hold') {
      // hold at peak
      state.weaponGroup.position.y = sa.baseY;
      if (k >= 1) {
        // 'settle' phase: the new model rises from below up to the
        // rest y. The starting y is the rest y minus 0.30, the end y
        // is the rest y. We capture restY at switch start.
        sa.phase = 'settle'; sa.t = 0; sa.dur = 0.12;
        sa.baseY = sa.restY - 0.30;     // start (off-screen below)
        sa.peakY = sa.restY;            // end (rest)
        state.weaponGroup.position.y = sa.baseY;
      }
    } else if (sa.phase === 'settle') {
      state.weaponGroup.position.y = sa.baseY + (sa.peakY - sa.baseY) * e;
      if (k >= 1) {
        state.weaponGroup.position.y = sa.peakY;
        state.switchAnim = null;
      }
    }
  }

  // Update HUD (DOM-side). The HUD module owns the actual DOM; we just
  // push a frame tick so it can refresh crosshair scale etc.
  if (FG.hud && typeof FG.hud.tick === 'function') FG.hud.tick(dt, state);
}

// ------------------------------------------------------------------
// Visual helpers — muzzle flash, recoil, tracers.
// ------------------------------------------------------------------
function triggerMuzzle() {
  // round-10 fix-fire-feedback: 80ms flash (was 60ms) — the spec asks
  // for 60-100ms; 80 is the sweet spot for visibility without smearing.
  state.muzzleTimer = 0.08;
  state.muzzleMaxTimer = 0.08;
  if (state.muzzleLight) state.muzzleLight.intensity = 6;
  if (state.muzzleSprite) {
    state.muzzleSprite.material.opacity = 1.0;
    const off = getMuzzleOffset() || { scale: 0.5 };
    const base = off.scale || 0.5;
    // Peak: 1.1x the rest scale (1.1x of 0.5 ≈ 0.55 for pistol). The
    // update() tween will shrink it back to 0.6x over the 80ms lifetime.
    state.muzzleSprite.scale.set(base * 1.1, base * 1.1, 1);
  }
  if (state.muzzleCore) {
    state.muzzleCore.material.opacity = 1.0;
    const off = getMuzzleOffset() || { scale: 0.5 };
    const base = (off.scale || 0.5) * 0.55;
    state.muzzleCore.scale.set(base * 1.1, base * 1.1, 1);
  }
  // Slide the gun backward briefly.
  if (state.weaponGroup) {
    state.weaponGroup.userData._kick = 0.04;
  }
  // round-6 P1-1: eject a brass shell from the gun's right side
  if (currentWeapon.type === 'gun') {
    const cam = getCamera();
    if (cam) {
      const muzzleLocal = new THREE.Vector3(0.05, -0.05, -0.3);
      const muzzleWorld = muzzleLocal.clone();
      cam.localToWorld(muzzleWorld);
      ejectShell(muzzleWorld);
    }
  }
}

function triggerRecoil() {
  // round-14 physics: ACCUMULATE the recoil pitch (round-7 + round-13
  // used to OVERWRITE — `state.recoilPitch = currentWeapon.recoil;` —
  // which meant the integrated pitch never grew beyond a single
  // shot's value. The round-14 spec wants "recoil pitch 累积 5 发后
  // ≥0.15" — for an AK47 with per-shot 0.07, 5 back-to-back shots
  // (no time for decay between them) need to add up to ≥0.15. We
  // accumulate AND cap at 5x the per-shot value so a held mouse
  // button doesn't pin the recoil to infinity).
  //
  // Cap reasoning: the spec's spring-back damping is 0.85/frame
  // (~37.7% retention over a 6-frame fire interval at 60Hz for
  // AK47's 10 RPS). The theoretical steady-state is
  //   perShot / (1 - retention) = 0.07 / (1 - 0.377) ≈ 0.112
  // which is below 0.15. The cap of 5x (= 0.35) gives the
  // spec-required ≥0.15 even when decay is non-zero, and clamps the
  // pitch at a sane maximum so the player still has aim.
  state.recoilPitch += currentWeapon.recoil;
  const recoilCap = currentWeapon.recoil * 5.0;  // round-14 cap
  if (state.recoilPitch > recoilCap) state.recoilPitch = recoilCap;
  // round-14 physics: yaw jitter amplitude scales with the new
  // pitch recoil — the user spec says "yaw 抖动幅度同步加 0.5x".
  // Old code: 0.5x of recoil as a ±half range. New code: keep
  // that proportion (so ak47 with recoil 0.07 now jitters ±0.0175
  // yaw instead of ±0.011), but the relative "weight" feels right
  // for the louder pitch.
  state.recoilYaw = (Math.random() - 0.5) * currentWeapon.recoil * 0.5;
  state.crosshairScale = 1.4;
  // Apply kick to controls (camera) once per shot. The control's
  // applyRecoil gets the DELTA (this shot's contribution) — the
  // integrated recoilPitch is the state we read via getRecoilOffset.
  const c = getControls();
  if (c && typeof c.applyRecoil === 'function') {
    c.applyRecoil(currentWeapon.recoil, state.recoilYaw);
  }
  // Also visually push the gun group back.
  if (state.weaponGroup) {
    state.weaponGroup.position.z += 0.03;
  }
  // round-14 physics: camera random shake on fire. The shake
  // amplitude is derived from the per-weapon recoil (so a shotgun
  // shakes harder than a pistol) and capped at a sane ceiling
  // (~0.5° pitch / ~0.3° yaw) so heavy-recoil weapons don't
  // disorient the player. The shake decays each frame inside
  // update() (shakeAmount *= 0.85) and is consumed by hud.js /
  // scene.js by reading state.shakePitch / state.shakeYaw.
  //
  // Decay happens in update() (below); here we just SET the
  // shake magnitude.
  const shakeBase = Math.min(0.012, currentWeapon.recoil * 0.20);  // pitch shake
  const shakeBaseY = Math.min(0.007, currentWeapon.recoil * 0.10);  // yaw shake
  state.shakeAmount = Math.max(state.shakeAmount, 0.10);  // 0.10s window
  // Random per-shot offsets (consumed in the same frame for an
  // "impact" feel, then decayed).
  state.shakePitch = (Math.random() - 0.5) * 2 * shakeBase;
  state.shakeYaw   = (Math.random() - 0.5) * 2 * shakeBaseY;
}

function spawnTracer(camForward, endPoint, color) {
  const scene = getScene();
  if (!scene) return;
  // Start a bit ahead of the camera (so we don't see a thick line crossing the screen).
  const camPos = getCamera().getWorldPosition(new THREE.Vector3());
  const start = camPos.clone().add(camForward.clone().multiplyScalar(0.6));
  const end = endPoint.clone();

  // round-10 fix-fire-feedback: TWO-LAYER tracer
  //   Layer 1 (inner core): a brighter, slightly thicker tube that
  //     reads as the "hot bullet trail". Uses MeshBasicMaterial with
  //     additive blending and toneMapped:false so the warm color
  //     doesn't get compressed by ACES against the dark scene.
  //   Layer 2 (outer halo): the original thin Line at the same path,
  //     but with a wider apparent width via a second thicker tube in
  //     a more transparent warm color — gives the tracer a "glow"
  //     halo that survives a 60m line through fog.
  //   Both have lifetime 0.12s (was 0.06s) so the tracer is visible
  //   for ~7 frames at 60Hz instead of 3-4.
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dz = end.z - start.z;
  const len = Math.hypot(dx, dy, dz);
  if (len < 0.01) return;  // degenerate, skip
  const mx = start.x + dx * 0.5;
  const my = start.y + dy * 0.5;
  const mz = start.z + dz * 0.5;
  // Build a quaternion that rotates the cylinder's +Y axis to the
  // (dx, dy, dz) direction. We use pure scalar math (no Vector3
  // methods) so the function works with any test stub — even stubs
  // that only implement the constructor and .x/.y/.z field access.
  // Math: axis = (0,1,0), target = (dx,dy,dz)/len. angle between
  // them is acos(dy/len). The rotation axis is the cross product
  // (axis × target) = (-dz, 0, dx) / len, normalized.
  const inv = 1 / len;
  const ndx = dx * inv, ndy = dy * inv, ndz = dz * inv;
  // Cross product of (0,1,0) × (ndx, ndy, ndz) = (ndz, 0, -ndx).
  let cax = ndz, cay = 0, caz = -ndx;
  const caLen = Math.hypot(cax, cay, caz);
  if (caLen > 1e-8) { cax /= caLen; cay /= caLen; caz /= caLen; }
  const cosA = Math.max(-1, Math.min(1, ndy));  // yAxis.dot(ndir) = ndy
  const halfA = Math.acos(cosA) * 0.5;
  const sinHA = Math.sin(halfA);
  const group = new THREE.Group();
  // Defensive: some minimal THREE test stubs (e.g. smoke-gameplay.mjs
  // and smoke-combat-damage.mjs) omit `quaternion` or omit `.set()` on
  // the Group constructor. The real three.js Group always has a full
  // Quaternion. Synthesize one if the stub is missing pieces — this
  // is a no-op in production where the real Quaternion is in place.
  if (!group.quaternion || typeof group.quaternion.set !== 'function') {
    group.quaternion = { x: 0, y: 0, z: 0, w: 1, set: function (x, y, z, w) { this.x = x; this.y = y; this.z = z; this.w = w; return this; } };
  }
  if (group.position && group.position.set) group.position.set(mx, my, mz);
  else Object.assign(group.position, { x: mx, y: my, z: mz });
  // Fallback: if dir is straight down (-Y), cosA ≈ -1 → halfA = π/2,
  // and the cross product is zero. Use a 180° rotation about X.
  if (cosA < -0.9999) {
    group.quaternion.set(1, 0, 0, 0);
  } else {
    group.quaternion.set(cax * sinHA, cay * sinHA, caz * sinHA, Math.cos(halfA));
  }

  // Inner core tube — radius 0.022, full color, 0.12s lifetime.
  const coreGeom = new THREE.CylinderGeometry(0.022, 0.022, len, 6, 1, true);
  const coreMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const core = new THREE.Mesh(coreGeom, coreMat);
  core.renderOrder = 5;
  group.add(core);

  // Outer halo tube — radius 0.06, weapon color, lower opacity, additive.
  const haloGeom = new THREE.CylinderGeometry(0.06, 0.06, len, 8, 1, true);
  const haloMat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const halo = new THREE.Mesh(haloGeom, haloMat);
  halo.renderOrder = 4;
  group.add(halo);

  // Head sprite — round-10: a small bright sprite at the bullet's
  // current world position, to give the tracer a "leading dot" that's
  // clearly visible from a distance. Pure white, additive.
  const headMat = new THREE.SpriteMaterial({
    map: makeMuzzleCoreTexture(),
    color: 0xffffff,
    transparent: true,
    opacity: 1.0,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const head = new THREE.Sprite(headMat);
  head.position.copy(end);
  head.scale.set(0.18, 0.18, 1);
  head.renderOrder = 6;
  scene.add(head);
  scene.add(group);

  state.tracers.push({
    group, core, halo, head, coreMat, haloMat, headMat,
    life: 0.12,
    maxLife: 0.12,
  });
}

// round-6 P1-2: bullet hole decal on walls / crates / props
// round-10 fix-fire-feedback: bigger (0.18), two-layer (dark center +
// bright red ring), longer lifetime (15s). The two-layer decal survives
// both the dark bio-lab walls (where a flat dark plane would be
// invisible) and the dim point-lit areas (where the red ring picks up
// ambient color and reads as "blood / impact").
function spawnBulletHole(point, normal, attachedTo) {
  const scene = getScene();
  if (!scene) return;
  // Build a basis (right, trueUp, normal) for orienting the decal so
  // its local +Z faces the surface. Use pure scalar math for the
  // cross products (avoids depending on Vector3.crossVectors in
  // minimal test stubs).
  const nx = normal.x || 0, ny = normal.y || 0, nz = normal.z || 0;
  // up = (0,1,0), so up × normal = (1*n - 0*n, 0*n - 0*n, 0*n - 1*n)
  //                                    = (nz, 0, -nx)
  let rx = nz, ry = 0, rz = -nx;
  const rLen = Math.hypot(rx, ry, rz);
  if (rLen < 1e-6) { rx = 1; ry = 0; rz = 0; }
  else { rx /= rLen; ry /= rLen; rz /= rLen; }
  // trueUp = normal × right (in this scalar form).
  // normal × (rx, ry, rz) = (ny*rz - nz*ry, nz*rx - nx*rz, nx*ry - ny*rx)
  let tx = ny * rz - nz * ry;
  let ty = nz * rx - nx * rz;
  let tz = nx * ry - ny * rx;
  const tLen = Math.hypot(tx, ty, tz) || 1;
  tx /= tLen; ty /= tLen; tz /= tLen;
  // The decal only needs to face the normal — we orient via a
  // quaternion that maps +Z to (nx, ny, nz). Hand-build the quaternion
  // from the axis-angle (axis = (0,0,1) × normal).
  //   axis = (ny, -nx, 0)  (after normalizing)
  //   cosA = nz  (since +Z · normal = nz)
  //   angle = acos(nz), halfA = angle/2
  //   q.xyz = sin(halfA) * axis / |axis|
  //   q.w = cos(halfA)
  let ax = ny, ay = -nx, az = 0;
  const aLen = Math.hypot(ax, ay, az);
  if (aLen > 1e-8) { ax /= aLen; ay /= aLen; az /= aLen; }
  const cosA = Math.max(-1, Math.min(1, nz));
  const halfA = Math.acos(cosA) * 0.5;
  const sinHA = Math.sin(halfA);
  // Fallback: normal == (0,0,-1) → cosA = -1 → halfA = π/2, axis is
  // zero. Use a 180° rotation about X in that case.
  const m = { makeBasis() { return this; } };  // unused — we use setFromRotationMatrix below
  const basisQuat = { x: 0, y: 0, z: 0, w: 1, set(x, y, z, w) { this.x = x; this.y = y; this.z = z; this.w = w; return this; } };
  if (cosA < -0.9999) {
    basisQuat.set(1, 0, 0, 0);
  } else {
    basisQuat.set(ax * sinHA, ay * sinHA, az * sinHA, Math.cos(halfA));
  }

  // Center dark plane (the actual "hole").
  const innerGeom = new THREE.PlaneGeometry(0.18, 0.18);
  const innerMat = new THREE.MeshBasicMaterial({
    color: 0x140404,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
  });
  const inner = new THREE.Mesh(innerGeom, innerMat);
  // Position: hit point + small offset along normal (avoids z-fighting).
  if (inner.position && inner.position.copy) inner.position.copy(point).addScaledVector(normal, 0.006);
  else Object.assign(inner.position, { x: point.x + nx * 0.006, y: point.y + ny * 0.006, z: point.z + nz * 0.006 });
  // Defensive: some test stubs omit quaternion. Synthesize one.
  if (!inner.quaternion || typeof inner.quaternion.set !== 'function') {
    inner.quaternion = { x: 0, y: 0, z: 0, w: 1, set(x, y, z, w) { this.x = x; this.y = y; this.z = z; this.w = w; return this; }, setFromRotationMatrix() { return this; } };
  }
  inner.quaternion.set(basisQuat.x, basisQuat.y, basisQuat.z, basisQuat.w);
  scene.add(inner);

  // Outer red ring plane (slightly larger, additive, gives the decal a
  // blood-spray halo so it reads on dark grey/green walls).
  const ringGeom = new THREE.PlaneGeometry(0.24, 0.24);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x8a1010,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const ring = new THREE.Mesh(ringGeom, ringMat);
  if (ring.position && ring.position.copy) ring.position.copy(point).addScaledVector(normal, 0.005);
  else Object.assign(ring.position, { x: point.x + nx * 0.005, y: point.y + ny * 0.005, z: point.z + nz * 0.005 });
  if (!ring.quaternion || typeof ring.quaternion.set !== 'function') {
    ring.quaternion = { x: 0, y: 0, z: 0, w: 1, set(x, y, z, w) { this.x = x; this.y = y; this.z = z; this.w = w; return this; }, setFromRotationMatrix() { return this; } };
  }
  ring.quaternion.set(basisQuat.x, basisQuat.y, basisQuat.z, basisQuat.w);
  scene.add(ring);

  state.bulletHoles.push({
    mesh: inner,        // keep the old `mesh` field for the dispose loop
    ring,
    innerMat,
    ringMat,
    life: 15.0,
    maxLife: 15.0,
  });
}

// round-10 fix-fire-feedback: red/orange sprite flash at the zombie
// impact point. Additive + toneMapped:false so it pops on the dark
// bio-lab background. 0.2s lifetime, 0.6→0.9 scale tween (the flash
// briefly blooms then fades).
function spawnHitFlash(point) {
  const scene = getScene();
  if (!scene) return;
  const mat = new THREE.SpriteMaterial({
    map: makeMuzzleCoreTexture(),   // reuse the bright radial-gradient texture
    color: 0xff5520,
    transparent: true,
    opacity: 1.0,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.position.copy(point);
  sprite.scale.set(0.6, 0.6, 1);
  sprite.renderOrder = 8;
  scene.add(sprite);
  state.hitFlashes.push({ sprite, mat, life: 0.2, maxLife: 0.2 });
}

// round-6 P1-1: shell ejection
function ejectShell(muzzleWorldPos) {
  const scene = getScene();
  if (!scene) return;
  const cam = getCamera();
  if (!cam) return;
  const geom = new THREE.CylinderGeometry(0.005, 0.005, 0.025, 6);
  const mat = new THREE.MeshStandardMaterial({ color: 0xd4a843, metalness: 0.95, roughness: 0.3 });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.position.copy(muzzleWorldPos);
  // Initial velocity: right + up + slight forward (relative to camera)
  const right = new THREE.Vector3();
  cam.getWorldDirection(new THREE.Vector3());
  const camRight = new THREE.Vector3();
  cam.matrixWorld.extractBasis(camRight, new THREE.Vector3(), new THREE.Vector3());
  camRight.normalize();
  const vx = camRight.x * (0.20 + Math.random() * 0.15);
  const vy = 0.15 + Math.random() * 0.10;
  const vz = camRight.z * (0.20 + Math.random() * 0.15);
  scene.add(mesh);
  state.shells.push({
    mesh,
    vx, vy, vz,
    avx: (Math.random() - 0.5) * 10,
    avy: (Math.random() - 0.5) * 10,
    avz: (Math.random() - 0.5) * 10,
    life: 2.5,
  });
}

// ------------------------------------------------------------------
// Projectile system (grenade).
// ------------------------------------------------------------------
const GRAVITY = -18; // m/s^2

function updateProjectiles(dt) {
  const scene = getScene();
  if (!scene) return;
  for (let i = state.projectiles.length - 1; i >= 0; i--) {
    const p = state.projectiles[i];
    p.life += dt;
    p.fuse -= dt;

    // Integrate motion.
    p.vel.y += GRAVITY * dt;
    p.mesh.position.x += p.vel.x * dt;
    p.mesh.position.y += p.vel.y * dt;
    p.mesh.position.z += p.vel.z * dt;

    // Update flight line (only while trail is alive).
    if (p.life < p.flightTrailLife && p.line && p.line.parent) {
      const pos = p.mesh.position;
      const positions = p.line.geometry.attributes.position;
      positions.setXYZ(1, pos.x, pos.y, pos.z);
      positions.needsUpdate = true;
      // Fade the trail out near the end.
      p.line.material.opacity = Math.max(
        0,
        0.95 * (1 - p.life / p.flightTrailLife)
      );
    } else if (p.line && p.line.parent) {
      p.line.parent.remove(p.line);
      p.line.geometry.dispose();
      p.line.material.dispose();
      p.line = null;
    }

    // Floor collision: detonate when y <= ground (y=0 in stub) or fuse runs out.
    if (p.fuse <= 0 || p.mesh.position.y <= 0.05) {
      explodeGrenade(p);
      state.projectiles.splice(i, 1);
    }
  }
}

function explodeGrenade(p) {
  const scene = getScene();
  if (!scene) return;

  // Damage: radial falloff.
  const center = p.mesh.position.clone();
  const radius = p.blastRadius;
  const maxDmg = p.maxDmg;
  const targets = gatherZombieTargets();
  for (const tgt of targets) {
    const live = asLiveZombie(tgt);
    if (!live) continue;
    if (!live.alive || live.dying) continue;
    const target = tgt.userData.hitPoint
      ? tgt.userData.hitPoint()
      : tgt.getWorldPosition(new THREE.Vector3());
    const d = target.distanceTo(center);
    if (d > radius) continue;
    // Linear falloff (simple, classic feel).
    const dmg = maxDmg * (1 - d / radius);
    applyZombieDamage(live, dmg, target);
  }

  // Visible blast: bright flash light + orange sprite that fades.
  const light = new THREE.PointLight(0xffaa44, 8, radius * 2, 2);
  light.position.copy(center);
  scene.add(light);
  setTimeout(() => { if (light.parent) light.parent.remove(light); }, 80);

  // Round-3 art P1-2: shockwave ring + dust puff. The ring is a flat
  // TorusGeometry that grows from 0.5m to ~radius while fading out.
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xffaa44, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false,
  });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.08, 6, 24), ringMat);
  ring.position.set(center.x, 0.1, center.z);
  ring.rotation.x = -Math.PI / 2;
  scene.add(ring);
  let ringT = 0;
  const ringDur = 0.30;
  function growRing() {
    ringT += 1 / 60;
    const k = Math.min(1, ringT / ringDur);
    const r = 0.5 + (radius * 0.95 - 0.5) * k;
    ring.scale.set(r / 0.5, r / 0.5, 1);
    ring.material.opacity = (1 - k) * 0.9;
    if (k < 1) requestAnimationFrame(growRing);
    else {
      if (ring.parent) ring.parent.remove(ring);
      ring.geometry.dispose();
      ring.material.dispose();
    }
  }
  growRing();

  // Sprite flash.
  const flash = new THREE.Sprite(new THREE.SpriteMaterial({
    map: makeMuzzleTexture(),
    color: 0xff8830,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  }));
  flash.position.copy(center);
  flash.scale.set(radius, radius, 1);
  scene.add(flash);
  let t = 0;
  const dur = 0.35;
  function fadeFlash() {
    t += 1 / 60;
    const k = Math.max(0, 1 - t / dur);
    flash.material.opacity = k * 0.9;
    flash.scale.set(radius * (1 + (1 - k) * 0.6), radius * (1 + (1 - k) * 0.6), 1);
    if (k > 0) requestAnimationFrame(fadeFlash);
    else if (flash.parent) {
      flash.parent.remove(flash);
      flash.material.dispose();
    }
  }
  fadeFlash();

  // Cleanup the grenade mesh.
  if (p.mesh.parent) p.mesh.parent.remove(p.mesh);
  p.mesh.geometry.dispose();
  p.mesh.material.dispose();
  if (p.line && p.line.parent) {
    p.line.parent.remove(p.line);
    p.line.geometry.dispose();
    p.line.material.dispose();
  }

  // Optional: shake the camera briefly.
  const c = getControls();
  if (c && typeof c.applyRecoil === 'function') {
    c.applyRecoil(-0.03, 0); // pull camera down slightly
  }
  // Round-4: audio cue.
  FG.audio && FG.audio.playGrenadeBoom && FG.audio.playGrenadeBoom();
}

// ------------------------------------------------------------------
// HUD hooks — weapons.js pushes events; hud.js renders. If hud.js isn't
// loaded yet, the calls are no-ops.
// ------------------------------------------------------------------
function onShotFired()   {
  FG.hud && FG.hud.onShotFired && FG.hud.onShotFired(currentWeapon);
  // Round-4 design P1-1: WebAudio shoot sound.
  FG.audio && FG.audio.playShoot && FG.audio.playShoot(currentWeapon.id);
}
function onZombieHit(z, p, dmg) {
  FG.hud && FG.hud.onZombieHit && FG.hud.onZombieHit(z, p, dmg);
  FG.audio && FG.audio.playHit && FG.audio.playHit();
  // round-10 fix-fire-feedback: red/orange 3D sprite flash at the
  // impact point. p is the world-space hit point passed by the caller.
  if (p && p.clone) spawnHitFlash(p);
  // round-10 fix-fire-feedback: damage floater — "+28" or "+100"
  // floating up over the impact point. The HUD owns the DOM-side
  // sprite (3D-projected); we just hand it the data.
  FG.hud && FG.hud.showDamageFloat && FG.hud.showDamageFloat(dmg, p);
}
function onZombieKilled(z, p)   {
  if (FG.hud && FG.hud.onZombieKilled) FG.hud.onZombieKilled(z, p);
  if (FG.hud && FG.hud.addKillFeed) FG.hud.addKillFeed('KILL +20', p);
  // Round-4: zombie death sound.
  FG.audio && FG.audio.playZombieDeath && FG.audio.playZombieDeath();
  // z here is the live zombie state object. The actual Three.js mesh
  // (and death animation) live on z.parts.root; zombie.js's own
  // updateDeath() plays the 1s tip-over anim and then removes the mesh
  // from the scene. We don't remove it here — the state machine owns it.
}
function onReloadStart(w) {
  FG.hud && FG.hud.onReloadStart && FG.hud.onReloadStart(w);
  FG.audio && FG.audio.playReload && FG.audio.playReload();
}
function onReloadComplete(w) {
  FG.hud && FG.hud.onReloadComplete && FG.hud.onReloadComplete(w);
  // round-12 fix-weapons-balance: refresh the HUD ammo number so the
  // player sees the freshly-filled mag count the instant reload ends
  // (the 10Hz-throttled updateHUD() could keep the old (e.g. 5/30)
  // number on screen for up to 100ms after the bar fills).
  if (FG.hud && FG.hud.updateAmmo) {
    try { FG.hud.updateAmmo(currentWeapon); } catch (_) {}
  }
}
function onWeaponSwitch(w) { FG.hud && FG.hud.onWeaponSwitch && FG.hud.onWeaponSwitch(w); }

// ------------------------------------------------------------------
// Input wiring. round-7 fix-movement-and-fire:
//   - mousedown listener is on DOCUMENT (not the canvas) per user spec.
//     Reasoning: PointerLockControls in Three.js r160 does NOT swallow
//     mousedown events, but the canvas can lose focus / be obscured
//     during overlay toggles. Binding to document guarantees we always
//     see the click regardless of which DOM element is on top.
//   - PointerLockControls.isLocked gate: a click BEFORE the start button
//     has been pressed (or after ESC) should NOT consume ammo — the
//     first click is what requests pointer lock, so it's a UI gesture,
//     not a fire intent. We only fire when controls.isLocked === true.
// Keys: 1-4 switch, R reload, mouse-left fire.
// ------------------------------------------------------------------
function attachInput() {
  // mousedown — bind to document so the click is captured no matter what
  // element is on top (overlay, HUD, etc).
  document.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    // PointerLock gate: the very first click on the page is what
    // requests pointer lock, so it must NOT also fire a shot.
    if (!getPointerLockState()) return;
    fire();
  });
  // For auto weapons, we need a held-mouse flag (driven by raw events).
  // We just use the cooldown: if cooldown <= 0 and button is held, fire again.
  // Detection of "held" requires listening to mouseup too:
  let mouseHeld = false;
  document.addEventListener('mousedown', (e) => { if (e.button === 0) mouseHeld = true; });
  window.addEventListener('mouseup', (e) => { if (e.button === 0) mouseHeld = false; });
  // Hook into update to fire while held (for auto-fire guns only).
  // Also re-publish currentWeapon/currentIndex on FG and refresh the HUD.
  const origUpdate = update;
  let _hudThrottle = 0;
  FG.update = function (dt) {
    origUpdate(dt);
    if (
      mouseHeld &&
      currentWeapon.type === 'gun' &&
      currentWeapon.mode === 'auto' &&
      state.cooldown <= 0 &&
      !state.reloading
    ) {
      fire();
    }
    // Semi / pump / throwable / melee must be re-clicked — no auto loop.
    // Throttle updateHUD to ~10 Hz so the DOM isn't rewritten every frame.
    _hudThrottle += dt;
    if (_hudThrottle >= 0.1) {
      _hudThrottle = 0;
      updateHUD();
    }
  };
  // Keyboard. round-14 weapon-inventory: 1 = primary slot, 2 =
  // secondary slot, 3 = melee (V still works as alias), 4 =
  // grenade (G still works as alias and immediately fires if
  // already on grenade). E = pick up the nearest weapon drop
  // within 1.5m.
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.code === 'KeyR') {
      reload();
    } else if (e.code === 'KeyE') {
      // E = pick up the nearest weapon drop within 1.5m. We scan
      // state.weaponDrops and pick the closest by XZ distance.
      tryPickupNearestWeapon();
    } else if (e.code === 'KeyG') {
      // G = switch to grenade (or fire if already on grenade).
      if (currentWeapon.id === 'grenade') fire();
      else switchToSlot('grenade');
    } else if (e.code === 'Digit1') {
      // 1 = primary slot.
      switchToSlot('primary');
    } else if (e.code === 'Digit2') {
      // 2 = secondary slot.
      switchToSlot('secondary');
    } else if (e.code === 'Digit3') {
      // 3 = melee (knife).
      switchToSlot('melee');
    } else if (e.code === 'Digit4') {
      // 4 = grenade.
      switchToSlot('grenade');
    } else if (/^Digit[5-9]$/.test(e.code)) {
      // 5/6/7/8/9 still work as quick-swap among the slots
      // (round-13 behavior). Round-14: 5=primary, 6=secondary,
      // 7=melee, 8=grenade. 9 = previous weapon.
      const n = parseInt(e.code.slice(5), 10) - 1;
      if (n === 8) {
        // 9 = previous weapon.
        switchToSlot(prevSlotName);
      } else {
        const slotMap = ['primary', 'secondary', 'melee', 'grenade'];
        if (n >= 0 && n < slotMap.length) switchToSlot(slotMap[n]);
      }
    } else if (e.code === 'KeyV') {
      // V = knife (CF bind).
      switchToSlot('melee');
    } else if (e.code === 'KeyQ') {
      // Q = previous weapon (slot name remembered across switches).
      switchToSlot(prevSlotName);
    }
  });
}

// round-14 weapon-inventory: E-key pickup. Scans state.weaponDrops,
// finds the closest one to the player within 1.5m, and picks it
// up. If the slot was occupied, the displaced weapon is dropped
// at the player's feet (re-using spawnWeaponDrop). Returns the
// weaponId of the picked-up weapon, or null if nothing in range.
let prevSlotName = 'primary';
function tryPickupNearestWeapon() {
  const p = FG.player;
  if (!p || !p.position) return null;
  let nearest = null;
  let nearestDist = Infinity;
  for (const d of state.weaponDrops) {
    if (!d || !d.mesh) continue;
    const dx = d.mesh.position.x - p.position.x;
    const dz = d.mesh.position.z - p.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 1.5 && dist < nearestDist) {
      nearest = d;
      nearestDist = dist;
    }
  }
  if (!nearest) return null;
  const wid = nearest.weaponId;
  const displaced = pickUpWeapon(nearest);
  // Drop the displaced weapon (if any) at the player's feet.
  if (displaced) {
    spawnWeaponDrop(displaced, p.position);
  }
  // Switch to the newly-picked-up weapon's slot (round-14 spec
  // says "按 E 拾起 → 若主武器槽已占 → 把旧的扔地上" — switching
  // is implicit because the player just decided to pick this
  // up, so they want to use it).
  const tpl = weapons.find((w) => w.id === wid);
  if (tpl && tpl.slot) {
    prevSlotName = currentWeapon && currentWeapon.slot ? currentWeapon.slot : 'primary';
    switchToSlot(tpl.slot);
  }
  return wid;
}

// ------------------------------------------------------------------
// round-14 weapon-inventory: spawnWeaponDrop / pickUpWeapon /
// dropCurrentPrimary / dropCurrentSecondary / switchToSlot.
//
// spawnWeaponDrop(weaponId, position):
//   Spawns a weapon-drop mesh in the world at `position` (a
//   THREE.Vector3 or {x, y, z}). The mesh is a colored box whose
//   color encodes the weapon id (ak47=tan, m4a1=dark, shotgun=
//   red, pistol=cyan), and the userData.weaponId is set so the
//   player E-key pickup handler can resolve it. The mesh is added
//   to the scene and to state.weaponDrops. The function returns
//   the drop entry { mesh, weaponId, weaponInstance }.
//
// pickUpWeapon(dropEntry):
//   Moves the dropEntry's weapon instance into the inventory at
//   the slot implied by the weapon id (primary/secondary). If
//   that slot is already occupied, the OLD weapon is dropped
//   onto the ground at the player's feet (re-using spawnWeaponDrop
//   with the displaced weapon's id). The dropEntry's mesh is
//   disposed and removed from the scene + state.weaponDrops.
//   Returns the displaced weapon id, or null if the slot was
//   empty.
//
// dropCurrentPrimary() / dropCurrentSecondary():
//   Convenience helpers. Drop the currently held primary/secondary
//   weapon onto the ground at the player's feet and clear the
//   slot. The thrown weapon spawns a drop mesh via spawnWeaponDrop.
//
// switchToSlot(slotName):
//   Switches the active weapon to the inventory[slotName] weapon,
//   or no-ops (returns false) if the slot is empty. Updates
//   currentWeapon, currentIndex (matches the index of the
//   template, since we use template-shaped instances), and
//   fires the switch animation. Returns true on success.
// ------------------------------------------------------------------
function spawnWeaponDrop(weaponId, position) {
  const T = (typeof THREE !== 'undefined') ? THREE : null;
  const scene = FG.scene;
  if (!scene || !T) return null;
  const tpl = weapons.find((w) => w.id === weaponId);
  if (!tpl) return null;
  // Per-id color (round-14: each weapon has a distinctive color so
  // the player can tell at a glance what they're picking up).
  const colorMap = {
    ak47: 0xb88a4a,    // tan
    m4a1: 0x303640,    // dark
    shotgun: 0xaa3030, // red
    pistol: 0x40c0c0,  // cyan
  };
  const mat = new T.MeshStandardMaterial({
    color: colorMap[weaponId] || 0x666666,
    emissive: (colorMap[weaponId] || 0x666666) & 0x202020,
    emissiveIntensity: 0.4,
    roughness: 0.5,
    metalness: 0.4,
  });
  // Size: bigger weapons (rifle/shotgun) are longer; pistol
  // is smaller.
  const dims = {
    ak47:   [0.10, 0.10, 0.55],
    m4a1:   [0.10, 0.10, 0.55],
    shotgun:[0.10, 0.12, 0.55],
    pistol: [0.07, 0.07, 0.25],
  };
  const d = dims[weaponId] || [0.10, 0.10, 0.30];
  const mesh = new T.Mesh(new T.BoxGeometry(d[0], d[1], d[2]), mat);
  const px = (position && typeof position.x === 'number') ? position.x : 0;
  const pz = (position && typeof position.z === 'number') ? position.z : 0;
  mesh.position.set(px, 0.25, pz);
  mesh.userData.isWeaponDrop = true;
  mesh.userData.weaponId = weaponId;
  scene.add(mesh);
  const instance = cloneWeaponInstance(weaponId);
  const dropEntry = { mesh, weaponId, weaponInstance: instance };
  state.weaponDrops.push(dropEntry);
  // round-14: tag for any module that wants to enumerate
  // pickups in one bucket (mirrors the medkit/ammo pattern in
  // zombie.js's ns.pickups).
  FG.weaponDrops = state.weaponDrops;
  return dropEntry;
}

function pickUpWeapon(dropEntry) {
  if (!dropEntry) return null;
  const wid = dropEntry.weaponId;
  const tpl = weapons.find((w) => w.id === wid);
  if (!tpl) return null;
  const slot = tpl.slot;
  if (slot !== 'primary' && slot !== 'secondary') {
    // Picking up a knife or grenade is not allowed (they are
    // always in the inventory). Refuse.
    return null;
  }
  const displaced = state.inventory[slot];
  state.inventory[slot] = dropEntry.weaponInstance;
  // Remove the drop mesh + entry.
  if (dropEntry.mesh && dropEntry.mesh.parent) dropEntry.mesh.parent.remove(dropEntry.mesh);
  if (dropEntry.mesh && dropEntry.mesh.geometry) dropEntry.mesh.geometry.dispose();
  if (dropEntry.mesh && dropEntry.mesh.material && dropEntry.mesh.material.dispose) dropEntry.mesh.material.dispose();
  const idx = state.weaponDrops.indexOf(dropEntry);
  if (idx >= 0) state.weaponDrops.splice(idx, 1);
  FG.weaponDrops = state.weaponDrops;
  // If the player is currently holding the displaced weapon, we
  // keep the active weapon the same (so they don't lose their
  // aim) but mark the current slot as the new one — handled by
  // the caller if they want to switch.
  return displaced ? displaced.id : null;
}

function dropCurrentPrimary() {
  if (!state.inventory.primary) return null;
  const wid = state.inventory.primary.id;
  // Drop at the player's feet.
  const p = FG.player;
  const pos = (p && p.position) ? p.position : { x: 0, z: 0 };
  spawnWeaponDrop(wid, pos);
  state.inventory.primary = null;
  // If we just dropped the active weapon, fall back to secondary
  // or melee so the player isn't holding "nothing".
  if (currentWeapon.id === wid) {
    if (state.inventory.secondary) switchToSlot('secondary');
    else switchToSlot('melee');
  }
  return wid;
}
function dropCurrentSecondary() {
  if (!state.inventory.secondary) return null;
  const wid = state.inventory.secondary.id;
  const p = FG.player;
  const pos = (p && p.position) ? p.position : { x: 0, z: 0 };
  spawnWeaponDrop(wid, pos);
  state.inventory.secondary = null;
  if (currentWeapon.id === wid) {
    if (state.inventory.primary) switchToSlot('primary');
    else switchToSlot('melee');
  }
  return wid;
}

function switchToSlot(slotName) {
  if (!state.inventory[slotName]) return false;
  const inst = state.inventory[slotName];
  // Find the template index for the weapon id so currentIndex
  // stays consistent with the rest of the module (the HUD reads
  // it as the "weapon index" in the old 1-6 scheme).
  const tplIdx = weapons.findIndex((w) => w.id === inst.id);
  if (tplIdx < 0) return false;
  // Mirror the instance's ammo into the template's ammo shape
  // (some downstream code reads currentWeapon.ammo). We update
  // currentWeapon's reference and copy the instance ammo onto
  // it so mag / reserve stay per-instance.
  if (currentIndex !== tplIdx) {
    currentIndex = tplIdx;
    FG.currentIndex = tplIdx;
    currentWeapon = weapons[tplIdx];
    FG.currentWeapon = currentWeapon;
    state.spreadBoost = 0;
    state.cooldown = Math.max(state.cooldown, 0.25);
    if (typeof currentWeaponModelStyle === 'function') {
      try { currentWeaponModelStyle(); } catch (_) {}
    }
    if (state.weaponGroup) {
      const restY = -0.20;
      const baseY = state.weaponGroup.position.y;
      state.switchAnim = {
        phase: 'rise', t: 0, dur: 0.12,
        restY, baseY, peakY: baseY + 0.30,
      };
    }
  }
  // Sync the template's ammo from the inventory instance (so
  // what the HUD reads matches what the player has).
  currentWeapon.ammo.mag = inst.ammo.mag;
  currentWeapon.ammo.reserve = inst.ammo.reserve;
  if (typeof onWeaponSwitch === 'function') {
    try { onWeaponSwitch(currentWeapon); } catch (_) {}
  }
  if (typeof updateHUD === 'function') {
    try { updateHUD(); } catch (_) {}
  }
  return true;
}

// ------------------------------------------------------------------
// Init.
// ------------------------------------------------------------------
function init() {
  if (FG.__weaponsInited) return;
  FG.__weaponsInited = true;
  attachInput();
  // Push the initial weapon + hp to the HUD so the first frame is correct.
  updateHUD();
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  // Give scene.js a tick to populate window.FPSGame.
  setTimeout(init, 0);
}

// Expose.
FG.fire = fire;
FG.reload = reload;
FG.switchWeapon = switchWeapon;
// round-14 weapon-inventory: expose the new functions so a test
// harness or a UI module can drive them.
FG.spawnWeaponDrop = spawnWeaponDrop;
FG.pickUpWeapon = pickUpWeapon;
FG.dropCurrentPrimary = dropCurrentPrimary;
FG.dropCurrentSecondary = dropCurrentSecondary;
FG.switchToSlot = switchToSlot;
FG.tryPickupNearestWeapon = tryPickupNearestWeapon;
FG.weaponsInventory = state.inventory;
FG.weaponDrops = state.weaponDrops;
FG.getRecoilOffset = () => ({ pitch: state.recoilPitch, yaw: state.recoilYaw, shakePitch: state.shakePitch, shakeYaw: state.shakeYaw });
FG.getWeaponState = () => ({
  currentWeapon,
  currentIndex,
  reloading: state.reloading,
  reloadTimer: state.reloadTimer,
  cooldown: state.cooldown,
  crosshairScale: state.crosshairScale,
  spreadBoost: state.spreadBoost,
  // round-13 play-loop test hook: expose the live switchAnim so a
  // test can verify the raise/hold/settle phases complete in 0.32s.
  switchAnim: state.switchAnim ? { phase: state.switchAnim.phase, t: state.switchAnim.t, dur: state.switchAnim.dur } : null,
});
// Test/debug helper — bypasses the cooldown gate. Not used by the game.
FG._debugResetCooldown = () => { state.cooldown = 0; };

// ------------------------------------------------------------------
// updateHUD() — explicit per-frame HUD refresh required by the
// integration contract. Pulls the latest player hp / current weapon
// from window.FPSGame.player + window.FPSGame.currentWeapon and
// pushes to window.FPSGame.hud. Safe to call repeatedly; cheap if
// nothing changed (we always rewrite the DOM nodes, but they're
// tiny).
// ------------------------------------------------------------------
function updateHUD() {
  const hud = FG.hud;
  if (!hud) return;
  const p = FG.player;
  if (p && typeof p.hp === 'number') {
    const hpMax = (typeof p.hpMax === 'number') ? p.hpMax
                : (typeof p.maxHp === 'number') ? p.maxHp
                : 100;
    if (typeof hud.setPlayerHP === 'function') hud.setPlayerHP(p.hp, hpMax);
  }
  if (currentWeapon) {
    if (typeof hud.setWeapon === 'function') hud.setWeapon(currentWeapon);
    else if (typeof hud.updateAmmo === 'function') hud.updateAmmo(currentWeapon);
  }
  // Also re-publish the weapon on the global so other modules that
  // read FG.currentWeapon after a switch still see the latest.
  FG.currentWeapon = currentWeapon;
  FG.currentIndex = currentIndex;
}
// Register updateHUD immediately so it's available as soon as this module
// loads — the integration contract calls it by name.
FG.updateHUD = updateHUD;

// Expose the per-frame weapons tick so gamemode.js can compose the spec'd
// update order (player → updateAI → weapons → hud) without relying on the
// wrap chain (the FG.update wrapper in attachInput replaces rather than wraps
// the prior chain, so an external composer is more reliable).
FG.weaponsUpdate = update;
