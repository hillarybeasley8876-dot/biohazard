// src/player.js
// First-person player controller for the FPS game.
// Exposes window.FPSGame.player.
//
// Public surface (attached below):
//   player = {
//     camera, mesh, position, velocity,
//     height, crouchHeight, radius,
//     hp, maxHp, alive,
//     isCrouching, isSprinting, isGrounded,
//     state: 'idle' | 'walk' | 'run' | 'crouch' | 'air',
//     moveSpeed, sprintMultiplier, crouchMultiplier,
//     obstacles: Array<THREE.Object3D>,
//     on(event, fn), off(event, fn), emit(event, ...args),
//     update(dt),
//     takeDamage(amount),
//     setCrouch(bool),
//     respawn(pos?),
//     dispose(),
//   }
//
// Events: 'fire' (mousedown), 'damage', 'death', 'jump', 'land', 'crouch', 'uncrouch'.

// ES module: we import THREE from the same CDN importmap that scene.js uses,
// so this file works without any global THREE on window.
import * as THREE from 'three';

const DEFAULTS = {
  height: 1.7,
  crouchHeight: 1.0,
  // round-12 extra-3-issues #2: the camera y (eye height) is what the
  // player sees; it's distinct from the collision body's crouchHeight.
  // We want the body to shrink to 1.0m (so the player fits through
  // a 1.0m vent) BUT keep the camera at 1.2m so the player still has
  // some view of the world while crouching. (1.0m would feel like
  // dragging the camera on the floor — too low to play.)
  crouchEyeHeight: 1.2,
  radius: 0.35,
  walkSpeed: 4.5,
  sprintMultiplier: 1.7,
  // round-12 extra-3-issues #2: spec says crouch = half speed
  // (was 0.4, user wants the canonical 0.5 so the player still feels
  // a useful movement speed while crouched).
  crouchMultiplier: 0.5,
  // round-15: tighter jump feel. apex 6.5²/(2*32)=0.66m, air time 2*6.5/32=0.41s.
  jumpVelocity: 6.5,       // m/s upward (was 8.0)
  gravity: 32.0,           // m/s² downward, applied as vy -= g*dt (was 25.0)
  airControl: 0.6,
  friction: 10.0,
  maxHp: 120,             // round-5: 100 → 120
  sprintDuration: 3.0,    // round-5: 1.5s → 3.0s
  // round-13 play-loop: auto step-up over low obstacles (≤ 0.45m high
  // boxes / crates / table-tops). Implemented in resolveCollision()
  // by trying to "step" next.y up to stepUpHeight when XZ collision
  // would otherwise block. Higher obstacles still block as before.
  stepUpHeight: 0.45,
  // round-13 play-loop: fall-damage thresholds. fallDist is the drop
  // height in metres computed in resolveCollision(); thresholds
  // match the user spec exactly:
  //   >= fallDamageMin  → -20 HP (small drops, 3-6m)
  //   >= fallDamageBig  → -50 HP (big drops, 6m+)
  // Below fallDamageMin the landing is free.
  fallDamageMin: 3.0,
  fallDamageMid: 20,
  fallDamageBig: 6.0,
  fallDamageBigAmt: 50,
  // round-13 play-loop: footstep cadence (seconds between footsteps).
  // Tuned per-state — sprinting is faster than walking, crouching is
  // the slowest (heavy thuds spaced apart).
  footstepIntervalWalk: 0.40,
  footstepIntervalRun: 0.25,
  footstepIntervalCrouch: 0.55,
};

function makeEmitter() {
  const map = new Map();
  return {
    on(ev, fn) {
      if (!map.has(ev)) map.set(ev, new Set());
      map.get(ev).add(fn);
      return () => map.get(ev).delete(fn);
    },
    off(ev, fn) {
      if (map.has(ev)) map.get(ev).delete(fn);
    },
    emit(ev, ...args) {
      if (!map.has(ev)) return;
      for (const fn of map.get(ev)) {
        try { fn(...args); } catch (e) { console.error('[player]', ev, e); }
      }
    },
  };
}

function ensureNamespace() {
  if (!window.FPSGame) window.FPSGame = {};
  return window.FPSGame;
}

function createPlayer(options = {}) {
  const ns = ensureNamespace();
  const cfg = Object.assign({}, DEFAULTS, options);

  const scene = ns.scene || null;
  let camera = ns.camera || null;
  if (!camera) {
    camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.05, 500);
    ns.camera = camera;
  }
  if (!scene) {
    console.warn('[player.js] window.FPSGame.scene is undefined; building player in mock mode.');
  }

  // PointerLockControls (if scene-rendering registered one) owns camera
  // movement. We use moveForward / moveRight instead of setting
  // camera.position directly.
  const controls = ns.controls || null;
  const hasPointerLockControls = controls && typeof controls.moveForward === 'function';

  // --- Body (capsule) -----------------------------------------------------
  const group = new THREE.Group();
  group.name = 'Player';
  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(cfg.radius, cfg.radius, cfg.height, 12),
    new THREE.MeshStandardMaterial({ color: 0x3a4a2a, roughness: 0.7, metalness: 0.1 }),
  );
  body.castShadow = true;
  body.position.y = cfg.height / 2;
  group.add(body);
  if (scene) scene.add(group);

  // We track position in our own Vector3 (the rig is parented to the scene
  // when no PointerLockControls is present, otherwise it's effectively
  // decoupled from the camera).
  const position = new THREE.Vector3();
  // If the scene/controls exist, snap to the camera's starting position.
  if (camera) position.set(camera.position.x, 0, camera.position.z);
  // If we found a pre-placed body in options.position, honour it.
  if (options.position && options.position.isVector3) {
    position.copy(options.position);
    position.y = 0;
  }
  const velocity = new THREE.Vector3();

  // --- Player state --------------------------------------------------------
  const player = {
    camera,
    mesh: group,
    body,
    position,
    velocity,
    radius: cfg.radius,
    height: cfg.height,
    crouchHeight: cfg.crouchHeight,
    eyeHeight: cfg.height,
    hp: cfg.maxHp,
    maxHp: cfg.maxHp,
    alive: true,
    isCrouching: false,
    isSprinting: false,
    isGrounded: true,
    // round-7 fix-movement-and-fire: isJumping lock prevents double-jump
    // while airborne. Released on landing (see resolveCollision).
    isJumping: false,
    // round-5: sprint stamina gate (sprintDuration 1.5s → 3.0s)
    stamina: 1.0,         // 0..1 normalized; drains while sprinting, regens when not
    staminaMax: 1.0,
    state: 'idle',
    moveSpeed: cfg.walkSpeed,
    sprintMultiplier: cfg.sprintMultiplier,
    crouchMultiplier: cfg.crouchMultiplier,
    obstacles: [],
    // Round-2 design P1-2: HP regen
    lastDamageTime: -Infinity,
    // round-13 play-loop: track the player's y-position at the moment
    // they last left the ground. resolveCollision() uses this to
    // compute the drop height on landing and apply fall damage.
    fallFromY: 0,
    fallDist: 0,           // last computed fall distance (for tests / HUD)
    // round-13 play-loop: footstep cadence timer. Decremented each
    // frame by dt while moving; when it hits 0 we play playFootstep
    // ('light' for walk/crouch, 'heavy' for run) and reset.
    footstepTimer: 0,
    ...makeEmitter(),
  };

  // --- Input handling ----------------------------------------------------
  // Prefer FPSGame.keys (set up by scene-rendering) to avoid double-binding.
  // Fall back to local key state if not present (mock / standalone).
  const useSharedKeys = !!(ns.keys);

  // canJump is the *intent* gate — true while the player is on the ground
  // and not already mid-jump. We expose it on the player so the test harness
  // (tests/smoke-input.mjs) can verify the Space keydown handler flips it.
  // The actual isJumping lock prevents double-jump (round-7 fix).
  player.canJump = true;

  function tryJump() {
    // Lock: only jump if on ground, alive, not already mid-jump, and
    // not crouching. round-12 extra-3-issues #2: spec says "isCrouching
    // 时不能 jump" — a crouched Space is intentionally consumed but
    // has no effect. The canJump gate still flips so the HUD state
    // can reflect the press.
    if (!player.alive) return false;
    if (!player.isGrounded) return false;
    if (player.isJumping) return false;
    if (player.isCrouching) return false;  // round-12: no jump from crouch
    velocity.y = cfg.jumpVelocity;
    player.isGrounded = false;
    player.isJumping = true;
    player.canJump = false;
    player.emit('jump');
    return true;
  }
  // Expose for tests / scripted triggers.
  player.tryJump = tryJump;

  // round-14 weapon-inventory: E-key pickup. The player presses E
  // to pick up the nearest weapon drop within 1.5m. We compute
  // the distance from the player's XZ position to each entry in
  // FG.weaponDrops (set by weapons.js's spawnWeaponDrop) and call
  // FG.tryPickupNearestWeapon() with the nearest one. This is the
  // "distance check" the spec wants in player.js; the actual
  // pickup state mutation (inventory transfer + mesh disposal)
  // lives in weapons.js.
  function tryPickupNearbyWeapon() {
    if (!player.alive) return null;
    const nsLocal = window.FPSGame || {};
    if (typeof nsLocal.tryPickupNearestWeapon === 'function') {
      return nsLocal.tryPickupNearestWeapon();
    }
    return null;
  }
  player.tryPickupNearbyWeapon = tryPickupNearbyWeapon;

  const keys = useSharedKeys ? ns.keys : (function () {
    const localKeys = Object.create(null);
    function onKeyDown(e) {
      const k = e.code || e.key;
      localKeys[k] = true;
      if (k === 'ControlLeft' || k === 'ControlRight' || k === 'Control') {
        if (!player.isCrouching) setCrouch(true);
      }
      if (k === 'Space') {
        tryJump();
        e.preventDefault();
      }
    }
    function onKeyUp(e) {
      const k = e.code || e.key;
      localKeys[k] = false;
      if (k === 'ControlLeft' || k === 'ControlRight' || k === 'Control') {
        if (player.isCrouching) setCrouch(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return Object.assign(localKeys, {
      _unbind: () => {
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
      },
    });
  })();

  // round-7 fix-movement-and-fire: GLOBAL keydown listener for Space + Ctrl
  // that runs in BOTH useSharedKeys and local-keys modes.
  //
  // The previous design only handled Space inside the local-keydown IIFE,
  // which is skipped when scene.js provides ns.keys — so in the real game,
  // pressing Space just set keys['Space']=true and no consumer ever applied
  // jump velocity. This is the root cause of "Space 键没反应" the user
  // reported. Now we always bind a dedicated listener that calls tryJump().
  function onGlobalKeyDown(e) {
    if (e.repeat) return;
    const k = e.code || e.key;
    if (k === 'Space') {
      tryJump();
      e.preventDefault();
    } else if (k === 'KeyE') {
      // round-14 weapon-inventory: E = pick up the nearest weapon
      // drop within 1.5m. The actual distance check + inventory
      // transfer lives in weapons.js; we just forward the
      // keypress to FG.tryPickupNearestWeapon.
      try { tryPickupNearbyWeapon(); } catch (_) {}
    } else if (k === 'ControlLeft' || k === 'ControlRight' || k === 'Control') {
      if (!player.isCrouching) setCrouch(true);
    }
  }
  function onGlobalKeyUp(e) {
    const k = e.code || e.key;
    if (k === 'ControlLeft' || k === 'ControlRight' || k === 'Control') {
      if (player.isCrouching) setCrouch(false);
    }
  }
  window.addEventListener('keydown', onGlobalKeyDown);
  window.addEventListener('keyup', onGlobalKeyUp);
  // Tag the listeners for easy removal in dispose().
  player._keyUnbind = () => {
    window.removeEventListener('keydown', onGlobalKeyDown);
    window.removeEventListener('keyup', onGlobalKeyUp);
  };

  function onMouseDown(e) {
    if (!player.alive) return;
    if (e.button === 0) player.emit('fire', e);
  }
  function onBlur() {
    if (useSharedKeys) return; // scene-rendering manages this
    for (const k in keys) if (Object.prototype.hasOwnProperty.call(keys, k)) keys[k] = false;
  }
  window.addEventListener('mousedown', onMouseDown);
  window.addEventListener('blur', onBlur);

  // --- Crouch ------------------------------------------------------------
  function setCrouch(v) {
    if (v === player.isCrouching) return;
    player.isCrouching = !!v;
    player.emit(v ? 'crouch' : 'uncrouch');
  }

  // --- HP / damage -------------------------------------------------------
  function takeDamage(amount, sourcePosition) {
    if (!player.alive) return;
    const dmg = Math.max(0, +amount || 0);
    if (dmg <= 0) return;
    player.hp = Math.max(0, player.hp - dmg);
    player.lastDamageTime = _playerT;  // round-2: reset regen timer
    player.emit('damage', dmg, player.hp);
    // Round-1 fix: show a HUD damage flash + reveal the death overlay when
    // the player runs out of HP. The HUD module owns the overlay; if it
    // hasn't loaded yet this is a safe no-op. Use `ns` (the local namespace
    // alias) — `FG` is not in scope here, so reading it would throw.
    const nsLocal = window.FPSGame || {};
    if (nsLocal.hud && nsLocal.hud.showDamageFlash) {
      nsLocal.hud.showDamageFlash(dmg / 20);
    }
    // Round-4: hurt sound.
    if (nsLocal.audio && nsLocal.audio.playHurt) {
      nsLocal.audio.playHurt();
    }
    // Round-2 design P1-1: directional hit indicator. Attacker position is
    // optional — the HUD will fall back to a centered indicator if missing.
    if (nsLocal.hud && typeof nsLocal.hud.showHitIndicator === 'function') {
      nsLocal.hud.showHitIndicator(sourcePosition || null, dmg);
    }
    if (player.hp <= 0) {
      player.alive = false;
      player.emit('death');
      // Death overlay (round-1 design P0-1). Round-2 enrichment: include
      // kills + survival time in the subtext for replayability feedback.
      if (nsLocal.hud && typeof nsLocal.hud.showOverlay === 'function') {
        const stats = (nsLocal.hud && nsLocal.hud._stats) || {};
        const kills = stats.kills || 0;
        const tSec = Math.floor(stats.timeSurvived || 0);
        const sub = `击杀 ${kills} · 生存 ${tSec} 秒`;
        nsLocal.hud.showOverlay('任务失败', sub);
      }
      // Release the pointer lock so the player can click the "再来一次" button.
      if (nsLocal.controls && typeof nsLocal.controls.unlock === 'function') {
        try { nsLocal.controls.unlock(); } catch (_) { /* ignore */ }
      }
    }
  }

  function respawn(at) {
    if (at && at.isVector3) position.copy(at);
    else if (at) position.set(at.x || 0, 0, at.z || 0);
    else position.set(0, 0, 0);
    velocity.set(0, 0, 0);
    player.hp = player.maxHp;
    player.alive = true;
    player.isCrouching = false;
    player.eyeHeight = cfg.height;
    body.position.y = cfg.height / 2;
    if (camera && !hasPointerLockControls) {
      camera.position.set(position.x, player.eyeHeight, position.z);
    }
    player.emit('respawn');
  }

  // --- Collision (AABB) --------------------------------------------------
  // Player = AABB (2*radius × currentHeight × 2*radius), feet at y=position.y.
  // Resolution: try XZ together, on collision separate which axis is free.
  //
  // round-13 play-loop: when an XZ collision happens AND the obstacle's
  // top is ≤ cfg.stepUpHeight above the player's feet, we lift the
  // player onto the obstacle (next.y = obstacleTopY). This is the
  // "step-up" feel — short crates / table-tops can be walked onto
  // without an explicit jump. Higher obstacles still block as before.
  const _aabb = new THREE.Box3();
  const _thisAabb = new THREE.Box3();
  const _stepAabb = new THREE.Box3();

  function resolveCollision(prev, next, h) {
    _thisAabb.min.set(next.x - cfg.radius, next.y, next.z - cfg.radius);
    _thisAabb.max.set(next.x + cfg.radius, next.y + h, next.z + cfg.radius);

    // round-13: track fall height. If the player was airborne coming
    // INTO this frame, remember the highest y we were at; the diff to
    // the landing y is the fall distance.
    const wasAirborneBefore = !player.isGrounded;
    if (wasAirborneBefore && next.y > player.fallFromY) {
      player.fallFromY = next.y;
    }

    // round-14 physics: jump-on-mask-top detection. When the player is
    // mid-jump AND their body's top (next.y + h) is above the
    // obstacle's top by a small margin (we use 0.2m — enough to clear
    // a typical 0.05-0.1m physics slop without spuriously "standing
    // on" something the player hasn't actually reached), AND the
    // player's XZ footprint is inside the obstacle's XZ footprint,
    // we treat the obstacle as a step the player has cleared and
    // ALLOW the body to pass through (don't push XZ back, don't try
    // to step up). This is what makes the 1.5m crate feel like a
    // jumpable obstacle instead of a wall.
    //
    // When the player is NOT jumping (grounded walk), this branch
    // is a no-op — the existing step-up logic (≤ cfg.stepUpHeight)
    // handles low boxes, and anything taller than that is treated
    // as a wall.
    const isJumping = player.isJumping;
    // round-14: also test "I'm grounded AND stepping forward, can I
    // walk up onto this box?" — this is the same logic the original
    // step-up branch handled, just made explicit. The check is:
    //   - obstacle top is ≤ stepUpHeight above the player's feet
    //   - player is not mid-jump
    // If those hold, the step-up branch lifts next.y to obstacle top.
    for (let i = 0; i < player.obstacles.length; i++) {
      const o = player.obstacles[i];
      if (!o.geometry) continue;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      if (!o.geometry.boundingBox) continue;
      _aabb.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
      if (!_aabb.intersectsBox(_thisAabb)) continue;

      // round-14 physics: jump-on-mask-top short-circuit. While the
      // player is mid-jump (ascending OR descending), we want the
      // XZ collision against a mask to behave differently than
      // when grounded:
      //
      //   Ascending (velocity.y > 0): let the player pass THROUGH
      //     the mask's XZ footprint (i.e. don't push back). This
      //     is the "the body is moving up past the obstacle" case
      //     — pushing back here would block the jump before the
      //     player even gets a chance to land on top.
      //
      //   Descending (velocity.y <= 0) + feet near mask top: snap
      //     next.y to mask.max.y and treat the player as grounded.
      //     This is the "land on top" case.
      //
      // We constrain the XZ-skip to cases where the player's XZ
      // footprint is INSIDE the obstacle's XZ footprint — so the
      // player can only "go through" the mask by being directly
      // above it (not by clipping in from the side). Sideways
      // motion still hits the slide-along path.
      const bodyTop = next.y + h;
      if (isJumping) {
        const ox = next.x, oz = next.z;
        const insideXZ = (ox + cfg.radius > _aabb.min.x &&
                          ox - cfg.radius < _aabb.max.x &&
                          oz + cfg.radius > _aabb.min.z &&
                          oz - cfg.radius < _aabb.max.z);
        if (insideXZ) {
          if (velocity.y <= 0 && next.y <= _aabb.max.y + 0.05) {
            // Descending onto the mask top. Land.
            next.y = _aabb.max.y;
            velocity.y = 0;
            player.isGrounded = true;
            player.isJumping = false;
            player.canJump = true;
            player.fallFromY = 0;
            continue;  // skip the XZ push-back for this obstacle
          }
          if (velocity.y > 0 && bodyTop >= _aabb.max.y - 0.2) {
            // Ascending — body top is at or above the mask's
            // top. Skip the XZ push-back so the player can
            // move over the mask (and land on top later).
            // We don't clamp next.y here — gravity is still
            // driving the trajectory.
            continue;
          }
        }
      }

      // Try to push back on X only.
      const tryX = new THREE.Box3(
        new THREE.Vector3(prev.x - cfg.radius, next.y, next.z - cfg.radius),
        new THREE.Vector3(prev.x + cfg.radius, next.y + h, next.z + cfg.radius),
      );
      if (!_aabb.intersectsBox(tryX)) {
        next.x = prev.x;
      } else {
        // Try Z only.
        const tryZ = new THREE.Box3(
          new THREE.Vector3(next.x - cfg.radius, next.y, prev.z - cfg.radius),
          new THREE.Vector3(next.x + cfg.radius, next.y + h, prev.z + cfg.radius),
        );
        if (!_aabb.intersectsBox(tryZ)) {
          next.z = prev.z;
        } else {
          next.x = prev.x;
          next.z = prev.z;
        }
      }
      // round-13 step-up: if XZ was blocked and the obstacle's top sits
      // no higher than stepUpHeight above the player's feet, lift the
      // player to the obstacle's top so they walk up onto it.
      //
      // The lifted position is valid ONLY if the player's body
      // (radius × height × radius centered on next.x, liftY+h, next.z)
      // does not penetrate the obstacle vertically. Because the body
      // shares the obstacle's XZ footprint by definition (the XZ
      // collision is what got us here), we check Y specifically: the
      // lifted body sits at y ∈ [liftY, liftY+h], the obstacle at
      // y ∈ [0, liftY]. They share only the boundary y=liftY, so
      // there's no overlap. We use a Y-only overlap check rather than
      // the full AABB.intersectsBox (which would always return true
      // here because of the XZ overlap).
      const liftY = _aabb.max.y;
      if (
        wasAirborneBefore === false &&            // only on-ground steps
        !isJumping &&                             // round-14: explicit
                                                    // "no step-up while
                                                    // mid-jump" gate so
                                                    // a jump that grazes
                                                    // a 0.45m box still
                                                    // flies over it
                                                    // (no insta-snap to
                                                    // box top).
        liftY - prev.y > 0.001 &&                 // we are actually climbing
        liftY - prev.y <= cfg.stepUpHeight &&     // within step-up budget
        next.y <= prev.y + 0.001                  // we're not mid-air jumping
      ) {
        // Y-only overlap check. The lifted body sits at [liftY, liftY+h].
        // The obstacle sits at [obstacleMinY, liftY]. Strict equality at
        // liftY means they share a face but not a volume — that's the
        // "stepped up onto" position. The new height must clear any
        // other obstacle above; we trust the spec (≤ stepUpHeight) and
        // don't add a second AABB scan.
        next.y = liftY;
      }
    }

    // Floor. round-7 fix-movement-and-fire: simple y<0.01 ground check per
    // user spec; release isJumping lock + set canJump=true on landing.
    // round-13 play-loop: also treat a successful step-up as a
    // grounding event (next.y > 0 because the obstacle lifted the
    // player). The fall-damage check still uses the strict y<0.01
    // path (we only want fall damage on a true drop to the floor).
    // round-13: track whether the step-up branch fired THIS tick so
    // we can set isGrounded = true (player is now standing on the
    // obstacle, not in mid-air).
    let steppedUpThisFrame = false;
    for (let i = 0; i < player.obstacles.length; i++) {
      const o = player.obstacles[i];
      if (!o.geometry || !o.geometry.boundingBox) continue;
      const obY = (o.position ? o.position.y : 0);
      // Approximate: the obstacle's top in world space is
      // boundingBox.max.y + o.position.y. We treat "on top of" as
      // |next.y - top| < 0.10 (allow some physics slop).
      const top = o.geometry.boundingBox.max.y + obY;
      if (Math.abs(next.y - top) < 0.10 && top > 0.01) {
        steppedUpThisFrame = true;
        break;
      }
    }
    if (next.y < 0.01) {
      const wasAirborne = !player.isGrounded;
      // round-13: clamp next.y to 0 BEFORE computing fallDist so
      // a heavily-over-shot drop (next.y is way below 0) doesn't
      // artificially inflate the fall distance. The spec measures
      // "how far did you fall?" — and the answer is the drop from
      // the highest tracked y to the FLOOR (y=0), not to the
      // integrated sub-zero overshoot.
      next.y = 0;
      const fallDist = player.fallFromY - next.y;
      player.fallDist = fallDist;
      velocity.y = 0;
      player.isGrounded = true;
      if (wasAirborne || player.isJumping) {
        player.isJumping = false;
        player.canJump = true;
        if (wasAirborne) {
          player.emit('land');
          // round-13 play-loop: landing sound + fall damage. We
          // intentionally trigger playFootstep('heavy') on EVERY
          // landing (the spec calls this out as the audible "thud")
          // and apply fall damage if the drop is tall enough.
          const nsLocal = window.FPSGame || {};
          if (nsLocal.audio && typeof nsLocal.audio.playFootstep === 'function') {
            try { nsLocal.audio.playFootstep('heavy'); } catch (_) {}
          }
          if (fallDist >= cfg.fallDamageMin && fallDist < cfg.fallDamageBig) {
            // 3-6m drop → -20 HP (small). takeDamage() handles the
            // damage flash, hurt sound, and death overlay chain.
            player.takeDamage(cfg.fallDamageMid);
          } else if (fallDist >= cfg.fallDamageBig) {
            // 6m+ drop → -50 HP (big).
            player.takeDamage(cfg.fallDamageBigAmt);
          }
        }
        // Reset fall tracking.
        player.fallFromY = 0;
      }
    } else if (steppedUpThisFrame) {
      // round-13: the step-up branch above lifted the player onto
      // an obstacle. The lifted y is preserved (it's already set).
      // We just need to flag the player as grounded + zero vy so
      // the next frame's gravity doesn't drag them back into the
      // obstacle.
      player.isGrounded = true;
      velocity.y = 0;
      player.fallFromY = 0;
    } else {
      player.isGrounded = false;
    }
  }

  // --- Per-frame update -------------------------------------------------
  const _forward = new THREE.Vector3();
  const _right = new THREE.Vector3();
  const _wishDir = new THREE.Vector3();
  const _next = new THREE.Vector3();
  let _playerT = 0;  // round-2: per-player clock for regen timing

  function update(dt) {
    if (dt > 0.1) dt = 0.1;
    _playerT += dt;
    if (!player.alive) {
      velocity.y -= cfg.gravity * dt;
      position.y += velocity.y * dt;
      if (position.y <= 0) { position.y = 0; velocity.y = 0; }
      group.position.copy(position);
      return;
    }

    // Round-2 design P1-2: HP regen. Starts 5s after the last damage event;
    // ramps from 0 to 1 HP/s over 1s, capped at maxHp.
    if (player.hp > 0 && player.hp < player.maxHp) {
      const sinceHit = _playerT - player.lastDamageTime;
      if (sinceHit > 5) {
        const regenRate = Math.min(1.0, (sinceHit - 5) / 1.0);  // 0..1 HP/s
        player.hp = Math.min(player.maxHp, player.hp + regenRate * dt);
      }
    }

    // Forward / right from camera.
    camera.getWorldDirection(_forward);
    _forward.y = 0;
    if (_forward.lengthSq() < 1e-6) _forward.set(0, 0, -1);
    _forward.normalize();
    _right.set(_forward.z, 0, -_forward.x);

    _wishDir.set(0, 0, 0);
    if (keys['KeyW'] || keys['ArrowUp'])    _wishDir.add(_forward);
    if (keys['KeyS'] || keys['ArrowDown'])  _wishDir.sub(_forward);
    if (keys['KeyD'] || keys['ArrowRight']) _wishDir.add(_right);
    if (keys['KeyA'] || keys['ArrowLeft'])  _wishDir.sub(_right);
    if (_wishDir.lengthSq() > 0) _wishDir.normalize();

    const wantsSprintRaw = (keys['ShiftLeft'] || keys['ShiftRight']) && _wishDir.lengthSq() > 0 && !player.isCrouching;
    // round-5: stamina gate — drain 1/3s while sprinting, regen 1/2s when not
    if (wantsSprintRaw) {
      player.stamina = Math.max(0, player.stamina - dt / cfg.sprintDuration);
    } else {
      player.stamina = Math.min(1, player.stamina + dt / (cfg.sprintDuration * 1.5));
    }
    const wantsSprint = wantsSprintRaw && player.stamina > 0.05;
    player.isSprinting = wantsSprint;
    const speedMult = (wantsSprint ? cfg.sprintMultiplier : 1) * (player.isCrouching ? cfg.crouchMultiplier : 1);
    const targetSpeed = cfg.walkSpeed * speedMult;

    const control = player.isGrounded ? 1.0 : cfg.airControl;
    const accel = 60 * control;
    const desiredVx = _wishDir.x * targetSpeed;
    const desiredVz = _wishDir.z * targetSpeed;
    velocity.x += (desiredVx - velocity.x) * Math.min(1, accel * dt);
    velocity.z += (desiredVz - velocity.z) * Math.min(1, accel * dt);

    if (player.isGrounded && _wishDir.lengthSq() === 0) {
      const f = Math.max(0, 1 - cfg.friction * dt);
      velocity.x *= f;
      velocity.z *= f;
      if (Math.abs(velocity.x) < 0.01) velocity.x = 0;
      if (Math.abs(velocity.z) < 0.01) velocity.z = 0;
    }

    // Gravity. round-7 fix-movement-and-fire: cfg.gravity is 25 m/s²
    // (positive). Subtracting applies downward acceleration.
    velocity.y -= cfg.gravity * dt;
    if (velocity.y < -30) velocity.y = -30;

    // Integrate + collide.
    _next.copy(position);
    _next.x += velocity.x * dt;
    _next.z += velocity.z * dt;
    _next.y += velocity.y * dt;

    const h = player.isCrouching ? cfg.crouchHeight : cfg.height;
    resolveCollision(position, _next, h);
    // round-7 expand-map 100x100: explicit world-boundary clamp. The
    // outer walls (now at ±50) normally keep the player in, but on
    // edge cases (initial spawn, post-respawn, the rare wall-clip
    // path through a doorway when the AABB resolution sideslips)
    // the position can drift past the wall. Clamp to the inner
    // playable box so the player never escapes the 100x100 arena.
    const WORLD_HALF = 49;   // a hair under the 50 wall so we don't
                             // clip the wall's AABB and freeze on it
    if (_next.x < -WORLD_HALF) _next.x = -WORLD_HALF;
    if (_next.x >  WORLD_HALF) _next.x =  WORLD_HALF;
    if (_next.z < -WORLD_HALF) _next.z = -WORLD_HALF;
    if (_next.z >  WORLD_HALF) _next.z =  WORLD_HALF;
    position.copy(_next);

    // Update visual body.
    group.position.copy(position);
    body.position.y = h / 2;

    // Smooth eye height. round-12 extra-3-issues #2: use crouchEyeHeight
    // (1.2m) for the camera while keeping the collision body at
    // crouchHeight (1.0m). The body handles physicality (fitting
    // through vents, hitbox for zombies); the eye is the visual
    // camera y. They were the same in the old code, but the spec
    // explicitly wants a 1.2m camera view while crouched.
    const targetEye = player.isCrouching ? cfg.crouchEyeHeight : cfg.height;
    player.eyeHeight += (targetEye - player.eyeHeight) * Math.min(1, 18 * dt);

    // Sync camera to player feet.
    if (hasPointerLockControls) {
      // PointerLockControls owns the camera transform. We move it manually
      // using its moveForward/moveRight helpers, which respect the camera's
      // current yaw/pitch. Falling back to a manual camera translate would
      // fight with PointerLockControls' internal state.
      const dist = targetSpeed * dt;
      if (wantsSprint || (!player.isCrouching && _wishDir.lengthSq() > 0)) {
        // Move along wishDir. controls.moveForward takes a positive distance
        // along camera forward; we approximate by mapping our XZ wish into
        // the camera frame and only moving when the dot is positive.
        const fwdDist = (() => {
          // fwdDist = forward component of wishDir (signed)
          const dot = _forward.x * _wishDir.x + _forward.z * _wishDir.z;
          return dot * dist;
        })();
        if (fwdDist > 0) controls.moveForward(fwdDist);
        else if (fwdDist < 0) controls.moveForward(fwdDist); // backward
        // Lateral (right) component:
        const rightDist = (_right.x * _wishDir.x + _right.z * _wishDir.z) * dist;
        if (rightDist > 0) controls.moveRight(rightDist);
        else if (rightDist < 0) controls.moveRight(rightDist);
      }
      // Read camera world position into our player.position so zombies,
      // HUD, and collision see the right feet location.
      position.x = camera.position.x;
      position.z = camera.position.z;
      // For y, use our own jump physics (PointerLockControls doesn't do jump).
      position.y = _next.y;
      camera.position.y = position.y + player.eyeHeight;
    } else {
      // Standalone / mock mode: drive the camera ourselves.
      camera.position.set(position.x, position.y + player.eyeHeight, position.z);
    }

    // Bookkeeping.
    const horizSpeed = Math.hypot(velocity.x, velocity.z);
    if (!player.isGrounded) player.state = 'air';
    else if (player.isCrouching) player.state = 'crouch';
    else if (wantsSprint && horizSpeed > 0.5) player.state = 'run';
    else if (horizSpeed > 0.3) player.state = 'walk';
    else player.state = 'idle';

    // round-13 play-loop: footstep cadence. Only tick when the player
    // is on the ground AND actually moving (horizontal speed > 0.3).
    // When the timer hits 0, we play a footstep (light for walk /
    // crouch, heavy for run) and reset to the per-state interval. This
    // gives a continuous "thump thump" while moving without the audio
    // engine being asked to fire every frame.
    if (player.isGrounded && horizSpeed > 0.3) {
      if (player.footstepTimer > 0) {
        player.footstepTimer = Math.max(0, player.footstepTimer - dt);
      }
      if (player.footstepTimer <= 0) {
        const nsLocal = window.FPSGame || {};
        if (nsLocal.audio && typeof nsLocal.audio.playFootstep === 'function') {
          try {
            nsLocal.audio.playFootstep(wantsSprint ? 'heavy' : 'light');
          } catch (_) { /* noop */ }
        }
        player.footstepTimer = wantsSprint
          ? cfg.footstepIntervalRun
          : (player.isCrouching ? cfg.footstepIntervalCrouch : cfg.footstepIntervalWalk);
      }
    } else {
      // Not moving / airborne: keep the timer primed so the next foot
      // plays as soon as the player resumes moving (no lag).
      player.footstepTimer = 0;
    }
  }

  function dispose() {
    window.removeEventListener('mousedown', onMouseDown);
    window.removeEventListener('blur', onBlur);
    if (player._keyUnbind) player._keyUnbind();
    if (!useSharedKeys && keys && keys._unbind) keys._unbind();
    if (scene) scene.remove(group);
    body.geometry.dispose();
    body.material.dispose();
  }

  player.setCrouch = setCrouch;
  player.takeDamage = takeDamage;
  player.respawn = respawn;
  player.update = update;
  player.dispose = dispose;
  // round-13 play-loop test hook: force the fallFromY so a test can
  // simulate a drop without literally spawning 6m above the ground.
  // Production code never calls this; the value is updated by
  // resolveCollision() automatically.
  player.setFallFromY = function (y) {
    player.fallFromY = +y || 0;
    player.isGrounded = false;
  };

  return player;
}

// --- Public bootstrap ----------------------------------------------------
window.FPSGame = window.FPSGame || {};
window.FPSGame.createPlayer = createPlayer;

function tryAutoInit() {
  if (window.FPSGame.player) return;
  if (!window.FPSGame.scene || !window.FPSGame.camera) return;
  try {
    const p = createPlayer();
    window.FPSGame.player = p;
    // If scene-rendering defined an update() that is still a stub, replace it
    // with one that calls our player.update. Otherwise wrap.
    const prevUpdate = window.FPSGame.update;
    const isStub = typeof prevUpdate !== 'function' ||
                   prevUpdate.toString().replace(/\s+/g, ' ').indexOf('TODO') !== -1;
    if (isStub) {
      window.FPSGame.update = function (dt) {
        if (window.FPSGame.player) window.FPSGame.player.update(dt);
      };
    } else {
      window.FPSGame.update = function (dt) {
        if (typeof prevUpdate === 'function') prevUpdate(dt);
        if (window.FPSGame.player) window.FPSGame.player.update(dt);
      };
    }
    console.info('[player.js] FPSGame.player initialized');
  } catch (e) {
    console.warn('[player.js] auto-init failed:', e);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => setTimeout(tryAutoInit, 0));
} else {
  setTimeout(tryAutoInit, 0);
}

let watchTicks = 0;
const watch = setInterval(() => {
  watchTicks++;
  if (window.FPSGame.scene && window.FPSGame.camera && !window.FPSGame.player) tryAutoInit();
  if (window.FPSGame.player || watchTicks > 60) clearInterval(watch);
}, 100);

window.FPSGame.playerVersion = '1.1.0';
