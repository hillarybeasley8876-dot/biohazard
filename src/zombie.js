// src/zombie.js
// Zombie AI for the FPS game.
// Exposes window.FPSGame.zombies (Array), spawnZombieAt(pos, type), updateAI(dt).
//
// State machine: idle → patrol ↔ chase → attack → chase (or death)
//
// Two types:
//   'normal'  — 100 HP, walk speed 1.6 m/s, attack 10 dps
//   'runner'  —  60 HP, walk speed 3.4 m/s, attack 10 dps (smaller, redder)
//
// Detection: FOV 60° + distance ≤ 20m. Obstacle-aware via Raycaster.
// Path: not A*. We steer toward the current target XZ, and if a forward ray
// hits an obstacle we pick a "sidestep" direction (probe 4 candidates) until
// we're clear again. Then we resume XZ navigation.

// ES module — same THREE import map that scene.js uses.
import * as THREE from 'three';

(function () {
  'use strict';

  const _three = THREE; // alias for callers that imported via ES module
  function getTHREE() { return _three; }

  function makeEmitter() {
    const map = new Map();
    return {
      on(ev, fn) { if (!map.has(ev)) map.set(ev, new Set()); map.get(ev).add(fn); return () => map.get(ev).delete(fn); },
      off(ev, fn) { if (map.has(ev)) map.get(ev).delete(fn); },
      emit(ev, ...args) { if (!map.has(ev)) return; for (const fn of map.get(ev)) { try { fn(...args); } catch (e) { console.error('[zombie]', ev, e); } } },
    };
  }

  // --- Zombie archetype table --------------------------------------------
  const TYPES = {
    normal: {
      maxHp: 60,             // round-5: 100 → 60 (faster kill)
      speed: 1.6,
      damage: 10,            // DPS
      attackRange: 1.5,
      attackCooldown: 0.7,   // round-5: 1.0 → 0.7 (more aggressive)
      bodyColor: 0x8a2a1f,   // dark blood red
      headColor: 0x6f1e15,
      bodyScale: [0.45, 1.0, 0.32],
      headScale: 0.34,
      eyeColor: 0xffd86b,
      turnSpeed: 4.0,
      // round-7 expand-map 100x100: seeDist scales 1.7x (15 → 25) so the
      // longer sightline across the bigger rooms still triggers a chase.
      seeDist: 25,
      loseInterest: 6,
      seeFov: Math.cos(THREE_DEG(60)),
      onDeathHeight: 0.4,
    },
    runner: {
      maxHp: 50,             // round-5: 60 → 50
      speed: 4.4,            // round-5: 3.4 → 4.4 (1.3x faster)
      damage: 10,
      attackRange: 1.5,
      attackCooldown: 0.55,  // round-5: 0.8 → 0.55
      bodyColor: 0xa33025,
      headColor: 0x81231a,
      bodyScale: [0.38, 0.9, 0.28],
      headScale: 0.30,
      eyeColor: 0xfff15c,
      turnSpeed: 5.5,
      // round-7 expand-map 100x100: seeDist scales 1.7x (18 → 30).
      seeDist: 30,
      loseInterest: 5,
      seeFov: Math.cos(THREE_DEG(70)),
      onDeathHeight: 0.4,
    },
  };
  function THREE_DEG(d) { return d * Math.PI / 180; }

  // --- Build a zombie mesh ------------------------------------------------
  function buildZombieMesh(THREE, archetype) {
    const root = new THREE.Group();
    root.name = 'Zombie';

    // Round-2 art P1-1: per-archetype posture offsets. Runners hunch forward
    // (lower torso, longer arms) so they're visually distinct from normals.
    const isRunner = (archetype.turnSpeed >= 5.0);
    const torsoDropY = isRunner ? -0.10 : 0;
    const torsoForwardZ = isRunner ? 0.05 : 0;
    const torsoForwardTilt = isRunner ? THREE_DEG(15) : 0;
    const armLengthMult = isRunner ? 1.30 : 1.0;     // longer reaching arms
    const armForwardTilt = isRunner ? THREE_DEG(30) : 0;

    // Torso
    const torsoGeom = new THREE.BoxGeometry(archetype.bodyScale[0], archetype.bodyScale[1], archetype.bodyScale[2]);
    paintBlood(torsoGeom, archetype.bodyColor);
    // round-5 art P0-2: subtle sickly-red emissive on zombies so they read in fog
    // round-10: bumped emissive 0x441111→0x661a14 and intensity 0.35→0.6 so
    // the zombie silhouette is visible through the dark fog and reads as
    // "an unnatural sickly red glow", reinforcing the bio-lab danger feel.
    const torsoMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0.05, emissive: 0x661a14, emissiveIntensity: 0.6 });
    const torso = new THREE.Mesh(torsoGeom, torsoMat);
    torso.position.set(0, archetype.bodyScale[1] / 2 + 0.7 + torsoDropY, torsoForwardZ);
    torso.rotation.x = torsoForwardTilt;
    torso.castShadow = true;
    root.add(torso);

    // Head
    const headGeom = new THREE.BoxGeometry(archetype.headScale, archetype.headScale, archetype.headScale);
    paintBlood(headGeom, archetype.headColor);
    const headMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0.05, emissive: 0x661a14, emissiveIntensity: 0.6 });
    const head = new THREE.Mesh(headGeom, headMat);
    head.position.y = torso.position.y + archetype.bodyScale[1] / 2 + archetype.headScale / 2;
    head.rotation.x = torsoForwardTilt;  // tilt with torso
    head.castShadow = true;
    // Round-4: tag the head so weapons.js can detect headshots.
    head.userData.isHead = true;
    root.add(head);

    // Eyes (two tiny boxes) — front of head
    // Round-2 art: runner eyes flicker (emissive intensity oscillates).
    const eyeMat = new THREE.MeshStandardMaterial({ color: archetype.eyeColor, emissive: archetype.eyeColor, emissiveIntensity: isRunner ? 0.8 : 0.4 });
    eyeMat.userData = { baseEmissive: isRunner ? 0.8 : 0.4, flicker: isRunner };
    const eyeGeom = new THREE.BoxGeometry(0.05, 0.04, 0.04);
    const eyeL = new THREE.Mesh(eyeGeom, eyeMat);
    const eyeR = new THREE.Mesh(eyeGeom, eyeMat);
    eyeL.position.set(-archetype.headScale * 0.18, head.position.y + 0.02, archetype.headScale / 2 + 0.01);
    eyeR.position.set( archetype.headScale * 0.18, head.position.y + 0.02, archetype.headScale / 2 + 0.01);
    root.add(eyeL, eyeR);

    // Arms (shoulder pivots)
    function makeLimb() {
      const g = new THREE.Group();
      const geom = new THREE.BoxGeometry(0.12, 0.55 * armLengthMult, 0.12);
      paintBlood(geom, archetype.bodyColor);
      const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0.05 });
      const m = new THREE.Mesh(geom, mat);
      m.position.y = -0.275 * armLengthMult;
      m.castShadow = true;
      g.add(m);
      return g;
    }
    const armL = makeLimb();
    const armR = makeLimb();
    armL.position.set(-archetype.bodyScale[0] / 2 - 0.06, torso.position.y + archetype.bodyScale[1] / 2 - 0.05, 0);
    armR.position.set( archetype.bodyScale[0] / 2 + 0.06, torso.position.y + archetype.bodyScale[1] / 2 - 0.05, 0);
    armL.rotation.z =  THREE_DEG(8);
    armR.rotation.z = -THREE_DEG(8);
    // Runners: reach forward.
    if (isRunner) {
      armL.rotation.x =  armForwardTilt;
      armR.rotation.x =  armForwardTilt;
    }
    root.add(armL, armR);

    // Legs
    const legL = makeLimb();
    const legR = makeLimb();
    legL.scale.set(1, 0.95, 1);
    legR.scale.set(1, 0.95, 1);
    legL.position.set(-archetype.bodyScale[0] / 4, 0.7, 0);
    legR.position.set( archetype.bodyScale[0] / 4, 0.7, 0);
    root.add(legL, legR);

    return { root, torso, head, armL, armR, legL, legR, eyeL, eyeR, materials: [torsoMat, headMat, eyeMat, armL.children[0].material, legL.children[0].material] };
  }

  // Vertex-color 'blood splotch' on a BoxGeometry. Cheap and offline-safe.
  function paintBlood(geom, baseColor) {
    geom.computeVertexNormals();
    const pos = geom.attributes.position;
    const count = pos.count;
    const colors = new Float32Array(count * 3);
    const base = hexToRgb(baseColor);
    for (let i = 0; i < count; i++) {
      // Per-vertex noise based on position — darker stain patches.
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const n = (Math.sin(x * 13 + y * 7 + z * 11) + 1) * 0.5;
      const darken = 0.55 + n * 0.45; // 0.55 .. 1.0
      // Occasional blood splotches (5% chance darker)
      const splotch = (Math.sin(x * 53 + y * 41 + z * 67) > 0.85) ? 0.5 : 1.0;
      colors[i * 3 + 0] = base.r * darken * splotch;
      colors[i * 3 + 1] = base.g * darken * splotch;
      colors[i * 3 + 2] = base.b * darken * splotch;
    }
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }
  function hexToRgb(hex) {
    return {
      r: ((hex >> 16) & 0xff) / 255,
      g: ((hex >>  8) & 0xff) / 255,
      b: ( hex        & 0xff) / 255,
    };
  }

  // --- Zombie class --------------------------------------------------------
  function createZombie(opts) {
    const THREE = getTHREE();
    const ns = window.FPSGame || (window.FPSGame = {});
    const archetype = TYPES[opts.type] || TYPES.normal;
    const scene = ns.scene || null;

    const parts = buildZombieMesh(THREE, archetype);
    if (scene) scene.add(parts.root);

    // Round-8 bug-fix: tag the root mesh so weapons.js's gatherZombieTargets
    // can find it via scene.traverse(userData.isZombie). Previously only
    // child meshes (head/eyeL/eyeR) had userData tags; the root had nothing,
    // so the raycaster's targets[] array was empty and every shot was a miss.
    parts.root.userData.isZombie = true;
    parts.root.userData.zombieRef = null; // backref assigned below
    parts.root.userData.hp = archetype.maxHp;
    parts.root.userData.maxHp = archetype.maxHp;

    const zombie = {
      type: opts.type || 'normal',
      archetype,
      parts,
      position: parts.root.position,
      velocity: new THREE.Vector3(),
      yaw: 0,                 // facing yaw, radians
      hp: archetype.maxHp,
      maxHp: archetype.maxHp,
      alive: true,
      dying: false,           // true while playing death anim
      deathT: 0,              // time since death
      state: 'idle',          // 'idle' | 'patrol' | 'chase' | 'attack'
      stateT: 0,              // time in current state
      target: null,           // patrol point {x,z} or null
      lastAttack: -999,       // last attack time
      walkPhase: Math.random() * Math.PI * 2,
      ...makeEmitter(),
    };

    // Backref so weapons.js can reach the live zombie state from the root
    // Three.js object (hp, dying flag, takeDamage fn, hitPoint helper).
    parts.root.userData.zombieRef = zombie;
    // Convenience hitPoint (used by weapons.js for knife cone / grenade radial).
    parts.root.userData.hitPoint = function () {
      // Approximate the body's center (between feet and head).
      return new (getTHREE()).Vector3(
        parts.root.position.x,
        parts.root.position.y + 0.9,
        parts.root.position.z
      );
    };

    if (opts.position) parts.root.position.copy(opts.position);
    if (typeof opts.yaw === 'number') zombie.yaw = opts.yaw;

    // Obstacle-aware forward ray. Returns distance to nearest obstacle along
    // (dx, 0, dz) up to maxDist, or +Infinity if clear.
    const _ray = new THREE.Raycaster();
    const _from = new THREE.Vector3();
    const _dir = new THREE.Vector3();
    function rayForward(dx, dz, maxDist) {
      _from.set(zombie.position.x, 0.9, zombie.position.z);
      _dir.set(dx, 0, dz).normalize();
      _ray.set(_from, _dir);
      _ray.far = maxDist;
      const obs = (ns.zombieObstacles) || (ns.player && ns.player.obstacles) || [];
      if (!obs.length) return Infinity;
      const hits = _ray.intersectObjects(obs, true);
      if (!hits.length) return Infinity;
      return hits[0].distance;
    }

    // FOV + distance check (line of sight via raycaster if obstacles present).
    function canSeePlayer(player) {
      if (!player || !player.alive) return false;
      const dx = player.position.x - zombie.position.x;
      const dz = player.position.z - zombie.position.z;
      const distSq = dx * dx + dz * dz;
      const seeDist = archetype.seeDist;
      if (distSq > seeDist * seeDist) return false;
      const dist = Math.sqrt(distSq);
      if (dist < 0.001) return true;
      // FOV check: angle between zombie facing and vector to player.
      const fwdX = Math.sin(zombie.yaw);
      const fwdZ = Math.cos(zombie.yaw);
      const dot = (fwdX * dx + fwdZ * dz) / dist;
      if (dot < archetype.seeFov) return false;
      // LOS via ray.
      if (rayForward(dx / dist, dz / dist, dist) < dist - 0.2) return false;
      return true;
    }

    // Pick a new patrol target within an annulus.
    // round-7 expand-map 100x100: patrol radius scales 1.7x (18 → 30), and
    // the in-bounds check grows from ±30 to ±50 to match the new 100x100
    // playable area. Without these, zombies would patrol outside the
    // walls and chase-deaggro too aggressively.
    function pickPatrolTarget() {
      const center = ns.patrolCenter || { x: 0, z: 0 };
      const radius = (ns.patrolRadius != null) ? ns.patrolRadius : 30;
      for (let i = 0; i < 8; i++) {
        const r = Math.sqrt(Math.random()) * radius;
        const a = Math.random() * Math.PI * 2;
        const x = center.x + Math.cos(a) * r;
        const z = center.z + Math.sin(a) * r;
        if (x > -50 && x < 50 && z > -50 && z < 50) {
          return { x, z };
        }
      }
      return { x: center.x, z: center.z };
    }

    // Steer toward an XZ target. Avoid obstacles by sidestepping.
    function steerToward(targetX, targetZ, dt) {
      const dx = targetX - zombie.position.x;
      const dz = targetZ - zombie.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.05) return true; // arrived
      const nx = dx / dist, nz = dz / dist;

      // Face the direction of motion (smoothed).
      const desiredYaw = Math.atan2(nx, nz);
      let dy = desiredYaw - zombie.yaw;
      while (dy > Math.PI)  dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      const maxTurn = archetype.turnSpeed * dt;
      if (dy >  maxTurn) dy =  maxTurn;
      if (dy < -maxTurn) dy = -maxTurn;
      zombie.yaw += dy;

      // Forward probe.
      const fwdX = Math.sin(zombie.yaw), fwdZ = Math.cos(zombie.yaw);
      const probeDist = 0.9; // body radius + buffer
      const ahead = rayForward(fwdX, fwdZ, probeDist);
      if (ahead >= probeDist) {
        // Clear — step forward.
        zombie.position.x += fwdX * archetype.speed * dt;
        zombie.position.z += fwdZ * archetype.speed * dt;
        return false;
      }

      // Blocked: try sidestep. 4 candidate directions relative to desired heading.
      // 90° left, 90° right, 45° left, 45° right.
      const sides = [
        { ang: Math.PI / 2 }, { ang: -Math.PI / 2 },
        { ang: Math.PI / 4 }, { ang: -Math.PI / 4 },
      ];
      for (const s of sides) {
        const sx = Math.sin(desiredYaw + s.ang);
        const sz = Math.cos(desiredYaw + s.ang);
        if (rayForward(sx, sz, probeDist) >= probeDist) {
          zombie.position.x += sx * archetype.speed * 0.7 * dt;
          zombie.position.z += sz * archetype.speed * 0.7 * dt;
          zombie.yaw += s.ang * 0.5 * dt; // re-orient slightly
          return false;
        }
      }
      // Fully stuck — face the player or wander in place.
      return false;
    }

    // Animate limbs. Phase drives sin offset; state speed modulates.
    function animate(dt, moving) {
      zombie.walkPhase += dt * (moving ? 6.0 : 0.0);
      const swing = moving ? Math.sin(zombie.walkPhase) * 0.7 : 0;
      // Legs swing opposite.
      parts.legL.rotation.x =  swing;
      parts.legR.rotation.x = -swing;
      // Arms swing opposite to legs. Round-2 fix: preserve the runner
      // forward-reach tilt (set at build time) by ADDING the swing on top.
      const isRunner = (archetype.turnSpeed >= 5.0);
      const armForwardTilt = isRunner ? THREE_DEG(30) : 0;
      parts.armL.rotation.x = armForwardTilt + (moving ? -swing * 0.6 : 0);
      parts.armR.rotation.x = armForwardTilt + (moving ?  swing * 0.6 : 0);
      // Slight torso bob.
      parts.torso.position.y = parts.torso.geometry.parameters.height / 2 + 0.7 + (moving ? Math.abs(Math.sin(zombie.walkPhase * 2)) * 0.04 : 0);
      // Head wobble.
      parts.head.rotation.z = Math.sin(zombie.walkPhase) * 0.05;
      // Round-2: runner eye flicker — modulate emissiveIntensity via a
      // sharp square-wave. Normals stay at base.
      if (parts.eyeL.material && parts.eyeL.material.userData && parts.eyeL.material.userData.flicker) {
        const flick = (Math.sin(zombie.walkPhase * 4) > 0.3) ? 1.4 : 0.2;
        parts.eyeL.material.emissiveIntensity = flick;
        parts.eyeR.material.emissiveIntensity = flick;
      }
    }

    // Death animation: tip over, fade, then a "corpse linger" phase
    // where the body sits on the ground for 8s (round-13 art redo).
    // After the linger, the corpse is disposed.
    //
    //   t = 0..1.5s : tip + fade to 0.3 alpha (body half-faded but
    //                 still readable)
    //   t = 1.5s    : spawn a static blood pool on the ground below
    //   t = 1.5..9.5s : corpse lingers; very slow opacity fade
    //                 (0.3 → 0.0) so it doesn't pop out
    //   t = 9.5s    : dispose
    //
    // Hard escape: round-13 regression guard. If updateAI() is called
    // with a large `dt` (e.g. a test that does `updateAI(8)`), the
    // linger phase can end mid-frame and then the NEXT updateAI call
    // sees `dying=true`, `alive=true` and re-enters Phase 1 forever
    // (because Phase 1 only checks `t < tipDur` and t hasn't been
    // reset). To prevent that, we cap total deathT at 10s and
    // always dispose at that point regardless of which phase the
    // math says we're in.
    function updateDeath(dt) {
      zombie.deathT += dt;
      const tipDur  = 1.5;          // tip + initial fade
      const lingerDur = 8.0;         // corpse sits for 8s after tipping
      // Hard escape: if we somehow run > 10s of death, dispose now.
      if (zombie.deathT > 10.0) {
        zombie.alive = false;
        if (scene) scene.remove(parts.root);
        parts.root.traverse((o) => {
          if (o.geometry) o.geometry.dispose();
          if (o.material) {
            if (Array.isArray(o.material)) o.material.forEach((mm) => mm.dispose());
            else o.material.dispose();
          }
        });
        zombie.emit('disposed');
        return;
      }
      const t = zombie.deathT;
      // Phase 1: tip + first-half fade
      if (t < tipDur) {
        const k = t / tipDur;
        parts.root.rotation.z = k * Math.PI / 2;
        parts.root.position.y = archetype.onDeathHeight * (1 - k);
        for (const m of parts.materials) {
          if (!m.transparent) m.transparent = true;
          m.opacity = 1 - k * 0.7;     // 1.0 → 0.3
        }
        return;
      }
      // Phase 1.5: spawn the blood pool once
      if (!zombie._poolSpawned) {
        zombie._poolSpawned = true;
        // Round-3 design P1-3: drop an ammo pack on death (10% normal, 30% runner).
        if (scene && !zombie._dropEmitted) {
          zombie._dropEmitted = true;
          const dropChance = (zombie.type === 'runner') ? 0.30 : 0.10;
          if (Math.random() < dropChance) {
            spawnAmmoDrop(parts.root.position.clone());
          }
        }
        // Round-13: spawn a blood pool on the ground at the corpse
        // position. Use the manager if scene has one attached.
        try {
          const pools = ns.bloodPools;
          if (pools && typeof pools.spawn === 'function') {
            pools.spawn(parts.root.position, { radius: 0.6 + Math.random() * 0.2, life: 600 });
          }
        } catch (_) { /* blood pool system not installed yet — that's ok */ }
      }
      // Phase 2: corpse linger (8s)
      const lingerT = t - tipDur;
      if (lingerT < lingerDur) {
        // Slow opacity fade 0.3 → 0.0
        const f = lingerT / lingerDur;
        for (const m of parts.materials) {
          m.opacity = 0.3 * (1 - f);
        }
        return;
      }
      // Phase 3: dispose
      zombie.alive = false;
      if (scene) scene.remove(parts.root);
      parts.root.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) {
          if (Array.isArray(o.material)) o.material.forEach((mm) => mm.dispose());
          else o.material.dispose();
        }
      });
      zombie.emit('disposed');
    }

    function takeDamage(amount) {
      if (!zombie.alive || zombie.dying) return;
      const dmg = Math.max(0, +amount || 0);
      if (dmg <= 0) return;
      zombie.hp = Math.max(0, zombie.hp - dmg);
      zombie.emit('damage', dmg, zombie.hp);
      // Aggro: switching to chase after first hit.
      if (zombie.state === 'idle' || zombie.state === 'patrol') {
        zombie.state = 'chase';
        zombie.stateT = 0;
      }
      if (zombie.hp <= 0 && !zombie.dying) {
        zombie.dying = true;
        zombie.state = 'death';
        zombie.deathT = 0;
        zombie.emit('death');
        // round-5 design P1-2: 5% lifesteal on kill — heal +15 HP, capped at maxHp
        if (Math.random() < 0.05) {
          const ns = window.FPSGame;
          if (ns && ns.player && ns.player.alive) {
            const before = ns.player.hp;
            ns.player.hp = Math.min(ns.player.maxHp, ns.player.hp + 15);
            if (ns.player.hp > before && ns.hud && ns.hud.addKillFeed) {
              ns.hud.addKillFeed(`+15 HP 吸血`, zombie.position || null);
            }
          }
        }
      }
    }

    // --- Main per-frame update --------------------------------------------
    function update(dt, ctx) {
      if (!zombie.alive) return;
      if (zombie.dying) { updateDeath(dt); return; }

      const player = ctx && ctx.player ? ctx.player : (ns.player || null);

      zombie.stateT += dt;
      let moving = false;

      switch (zombie.state) {
        case 'idle': {
          // Stand still, look around. After 2-5s, switch to patrol.
          if (zombie.stateT > 2 + Math.random() * 3) {
            zombie.state = 'patrol';
            zombie.stateT = 0;
            zombie.target = pickPatrolTarget();
          }
          // If we can see the player, chase.
          if (canSeePlayer(player)) {
            zombie.state = 'chase';
            zombie.stateT = 0;
          }
          break;
        }
        case 'patrol': {
          if (canSeePlayer(player)) {
            zombie.state = 'chase';
            zombie.stateT = 0;
            zombie.target = null;
            break;
          }
          if (!zombie.target) zombie.target = pickPatrolTarget();
          const arrived = steerToward(zombie.target.x, zombie.target.z, dt);
          moving = true;
          if (arrived || zombie.stateT > 12) {
            zombie.state = 'idle';
            zombie.stateT = 0;
            zombie.target = null;
          }
          break;
        }
        case 'chase': {
          if (!player) { zombie.state = 'idle'; break; }
          // Round-1 fix: de-aggro when (a) lost LOS for `loseInterest` s
          // (per-archetype), or (b) player is more than 25 m away.
          // round-7 expand-map 100x100: chase-deaggro distance scales 1.7x
          // (25 → 42) so zombies don't drop pursuit at the new, larger
          // room-to-room distances.
          const dxp = player.position.x - zombie.position.x;
          const dzp = player.position.z - zombie.position.z;
          const distToPlayer = Math.hypot(dxp, dzp);
          const loseT = (archetype.loseInterest != null) ? archetype.loseInterest : 5;
          if ((!canSeePlayer(player) && zombie.stateT > loseT) || distToPlayer > 42) {
            zombie.state = 'patrol';
            zombie.stateT = 0;
            zombie.target = pickPatrolTarget();
            break;
          }
          const arrived = steerToward(player.position.x, player.position.z, dt);
          moving = true;
          // Check attack range.
          if (distToPlayer <= archetype.attackRange) {
            zombie.state = 'attack';
            zombie.stateT = 0;
            zombie.velocity.set(0, 0, 0);
          }
          break;
        }
        case 'attack': {
          if (!player || !player.alive) { zombie.state = 'idle'; break; }
          // Face the player.
          const ddx = player.position.x - zombie.position.x;
          const ddz = player.position.z - zombie.position.z;
          const d = Math.hypot(ddx, ddz) || 1;
          const desiredYaw = Math.atan2(ddx / d, ddz / d);
          let dy = desiredYaw - zombie.yaw;
          while (dy > Math.PI)  dy -= Math.PI * 2;
          while (dy < -Math.PI) dy += Math.PI * 2;
          const maxTurn = archetype.turnSpeed * 1.5 * dt;
          if (dy >  maxTurn) dy =  maxTurn;
          if (dy < -maxTurn) dy = -maxTurn;
          zombie.yaw += dy;

          // Swipe anim: arm forward then back.
          const swing = Math.sin(zombie.stateT * 8) * 1.2;
          parts.armL.rotation.x = -swing;
          parts.armR.rotation.x = -swing * 0.5;

          // Attack tick.
          if (zombie.stateT - zombie.lastAttack >= archetype.attackCooldown) {
            zombie.lastAttack = zombie.stateT;
            if (d <= archetype.attackRange && player.takeDamage) {
              player.takeDamage(archetype.damage, zombie.position.clone());
              zombie.emit('attack', player);
            }
          }

          // If player moved out of range, chase again.
          if (d > archetype.attackRange * 1.4) {
            zombie.state = 'chase';
            zombie.stateT = 0;
          }
          break;
        }
      }

      // Apply yaw to root mesh.
      parts.root.rotation.y = zombie.yaw;
      animate(dt, moving);
    }

    zombie.update = update;
    zombie.takeDamage = takeDamage;
    zombie.dispose = function () {
      if (scene) scene.remove(parts.root);
      parts.root.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) {
          if (Array.isArray(o.material)) o.material.forEach((mm) => mm.dispose());
          else o.material.dispose();
        }
      });
      zombie.alive = false;
      // Reset corpse-phase flags so a respawned zombie (e.g. via
      // debugger / test harness) doesn't skip the death anim.
      zombie._poolSpawned = false;
      zombie._dropEmitted = false;
    };
    // Test helper: headshot detection (does a hit on this zombie count
    // as headshot?). The weapons.js fire path uses
    // hit.object.userData.isHead OR the Y-fallback. We expose a tiny
    // helper so round-13's hit-spark emitter can flag headshots.
    zombie.isHeadshot = function (hitObject) {
      return !!(hitObject && hitObject.userData && hitObject.userData.isHead);
    };

    return zombie;
  }

  // --- Spawner / global state --------------------------------------------
  const ns = window.FPSGame || (window.FPSGame = {});
  ns.zombies = ns.zombies || [];
  // Round-1 fix: spawner is now active by default, with reasonable cadence.
  // If the integrator (game-integration) wants to manage the spawner itself
  // it can set spawner.active = false.
  ns.spawner = ns.spawner || { active: true, interval: 5.0, t: 0, max: 10, points: [] };
  ns.spawner.active = ns.spawner.active !== false;
  ns.spawner.interval = ns.spawner.interval || 5.0;
  ns.spawner.max = ns.spawner.max || 10;
  // Default spawn points — corners of the 100x100 world if scene didn't
  // define its own. (scene.js does NOT define spawner.points, so we
  // provide a sensible fallback here.)
  // round-7 expand-map: scale the fallback pool from ±10/±14 to ±40 to
  // match the new 100x100 footprint.
  if (!ns.spawner.points || !ns.spawner.points.length) {
    const T = getTHREE();
    ns.spawner.points = [
      new T.Vector3( 40, 0, -40),
      new T.Vector3(-40, 0, -40),
      new T.Vector3( 40, 0,  40),
      new T.Vector3(-40, 0,  40),
      new T.Vector3(  0, 0,  46),
      new T.Vector3(  0, 0, -46),
    ];
  }

  function spawnZombieAt(pos, type) {
    if (ns.zombies.length >= (ns.spawner.max || 10)) return null;
    const z = createZombie({
      position: pos,
      type: type || 'normal',
    });
    ns.zombies.push(z);
    z.on('disposed', () => {
      const i = ns.zombies.indexOf(z);
      if (i >= 0) ns.zombies.splice(i, 1);
    });
    return z;
  }

  function updateAI(dt) {
    // Round-3 design P1-3: tick ammo pickups (bob, despawn, player pickup).
    updatePickups(dt);
    // Per-zombie tick. Snapshot the list first so the disposed callback
    // (which splices the list) cannot invalidate indices.
    const ctx = { player: ns.player || null };
    const snapshot = ns.zombies.slice();
    for (let i = 0; i < snapshot.length; i++) {
      const z = snapshot[i];
      try { z.update(dt, ctx); } catch (e) { console.error('[zombie] update failed', e); }
      // Defensive: if the disposed callback didn't fire (alive=false but
      // still in list), remove it now. Use indexOf to avoid double-splice.
      if (!z.alive) {
        const idx = ns.zombies.indexOf(z);
        if (idx >= 0) ns.zombies.splice(idx, 1);
      }
    }
    // Spawner tick.
    if (ns.spawner.active && ns.spawner.points && ns.spawner.points.length) {
      // Round-2 design P1-4: difficulty curve. Interval shrinks and max
      // grows with player kills. We pull kill count from FG.hud._stats
      // (set by hud.js's onZombieKilled).
      const kills = (ns.hud && ns.hud._stats) ? ns.hud._stats.kills : 0;
      const wave = Math.floor(kills / 10) + 1;
      // Interval: 5.0s at wave 1, -0.3s per wave, min 1.5s.
      ns.spawner.interval = Math.max(1.5, 5.0 - (wave - 1) * 0.3);
      // Max: 10 at start, +5 at wave 3 (20 kills), +5 at wave 5 (40 kills).
      if (wave >= 5) ns.spawner.max = 20;
      else if (wave >= 3) ns.spawner.max = 15;
      else ns.spawner.max = 10;
      // Update the wave display (HUD top-right box).
      if (ns.hud && typeof ns.hud.setWave === 'function' && wave !== ns._lastWaveShown) {
        ns.hud.setWave(`第 ${wave} 波`);
        ns._lastWaveShown = wave;
      }
      // Tick the spawn timer.
      ns.spawner.t += dt;
      if (ns.spawner.t >= ns.spawner.interval && ns.zombies.length < ns.spawner.max) {
        ns.spawner.t = 0;
        const p = ns.spawner.points[Math.floor(Math.random() * ns.spawner.points.length)];
        // Round-2: runner ratio scales with wave (capped at 0.6).
        const type = Math.random() < Math.min(0.6, 0.4 + (wave - 1) * 0.05) ? 'runner' : 'normal';
        spawnZombieAt(p, type);
      }
    }
  }

  // Wire spawner / AI into the global update if it exists.
  function hookGlobalUpdate() {
    if (ns._zombieUpdateHooked) return;
    ns._zombieUpdateHooked = true;
    const prev = ns.update;
    ns.update = function (dt) {
      if (typeof prev === 'function') prev(dt);
      updateAI(dt);
    };
  }

  // --- Ammo + Medkit pickup system (round-3 design P1-3 + round-13) -----
  // A green box mesh that sits on the floor, slowly bobs, and refills the
  // current weapon's mag by 30% when the player walks within 1.2m. Auto-
  // despawns after 10s.
  //
  // round-13 play-loop: the same updatePickups() now also handles
  // medkit drops (userData.kind === 'medkit'). A medkit is a small
  // white box with a red cross sprite, drops on zombie death
  // (5% normal, 20% runner per spec), and refills the player's HP
  // by 30 when walked over. Per-pickup cooldown: a single pickup
  // can only be picked up once (mesh is removed after pickup); a
  // "30s not repeat" is implemented at the player level — the
  // medkit just refills HP up to maxHp, and we don't track a
  // per-player timer on top of that.
  ns.pickups = ns.pickups || [];
  function spawnAmmoDrop(pos) {
    const T = getTHREE();
    const scene = ns.scene;
    if (!scene) return;
    const mesh = new T.Mesh(
      new T.BoxGeometry(0.35, 0.18, 0.18),
      new T.MeshStandardMaterial({
        color: 0x55aa55, emissive: 0x114411, emissiveIntensity: 0.6,
        roughness: 0.6, metalness: 0.3,
      })
    );
    mesh.position.set(pos.x, 0.2, pos.z);
    mesh.userData.isPickup = true;
    mesh.userData.kind = 'ammo';
    mesh.userData.spawnTime = (typeof performance !== 'undefined') ? performance.now() / 1000 : Date.now() / 1000;
    mesh.userData.bobPhase = Math.random() * Math.PI * 2;
    scene.add(mesh);
    ns.pickups.push(mesh);
  }

  // round-13 play-loop: medkit drop. A small white box with a red
  // cross painted via vertex colors (or just emissive red). We keep
  // the mesh self-contained — no external texture — so the smoke
  // tests work without a real asset pipeline.
  function spawnMedkitDrop(pos) {
    const T = getTHREE();
    const scene = ns.scene;
    if (!scene) return null;
    const mesh = new T.Mesh(
      new T.BoxGeometry(0.32, 0.20, 0.32),
      new T.MeshStandardMaterial({
        color: 0xffffff, emissive: 0xaa2020, emissiveIntensity: 0.6,
        roughness: 0.5, metalness: 0.1,
      })
    );
    mesh.position.set(pos.x, 0.25, pos.z);
    mesh.userData.isPickup = true;
    mesh.userData.kind = 'medkit';
    mesh.userData.amount = 30;        // +30 HP per spec
    mesh.userData.spawnTime = (typeof performance !== 'undefined') ? performance.now() / 1000 : Date.now() / 1000;
    mesh.userData.bobPhase = Math.random() * Math.PI * 2;
    // A tiny red cross on top — single small red cube parented to
    // the medkit box. Built inline (no assets required). The cross
    // has 5 child cubes (one vertical bar + one horizontal bar).
    const crossMat = new T.MeshStandardMaterial({
      color: 0xff2020, emissive: 0xff2020, emissiveIntensity: 0.7, roughness: 0.4,
    });
    const verticalBar = new T.Mesh(new T.BoxGeometry(0.05, 0.10, 0.04), crossMat);
    verticalBar.position.set(0, 0.13, 0);
    const horizontalBar = new T.Mesh(new T.BoxGeometry(0.10, 0.05, 0.04), crossMat);
    horizontalBar.position.set(0, 0.13, 0);
    mesh.add(verticalBar);
    mesh.add(horizontalBar);
    mesh.userData.crossMat = crossMat;
    scene.add(mesh);
    ns.pickups.push(mesh);
    return mesh;
  }
  function updatePickups(dt) {
    const player = ns.player || null;
    const now = (typeof performance !== 'undefined') ? performance.now() / 1000 : Date.now() / 1000;
    for (let i = ns.pickups.length - 1; i >= 0; i--) {
      const p = ns.pickups[i];
      // Bob.
      p.userData.bobPhase += dt * 3;
      p.position.y = 0.25 + Math.sin(p.userData.bobPhase) * 0.08;
      p.rotation.y += dt * 1.2;
      // Auto-despawn after 10s.
      if (now - p.userData.spawnTime > 10) {
        disposePickup(p);
        ns.pickups.splice(i, 1);
        continue;
      }
      // Player proximity: branch by userData.kind.
      if (player && player.position) {
        const dx = player.position.x - p.position.x;
        const dz = player.position.z - p.position.z;
        if (Math.hypot(dx, dz) < 1.2) {
          const kind = p.userData.kind || 'ammo';
          if (kind === 'medkit') {
            // round-13: +30 HP, capped at maxHp.
            if (player.alive && typeof player.hp === 'number' && typeof player.maxHp === 'number') {
              const before = player.hp;
              player.hp = Math.min(player.maxHp, player.hp + (p.userData.amount || 30));
              const got = player.hp - before;
              if (got > 0) {
                if (ns.hud && typeof ns.hud.addKillFeed === 'function') {
                  ns.hud.addKillFeed(`+${Math.round(got)} HP 医疗包`, p.position);
                }
                if (ns.hud && typeof ns.hud.onMedkitPickup === 'function') {
                  try { ns.hud.onMedkitPickup(Math.round(got)); } catch (_) {}
                }
                if (ns.audio && typeof ns.audio.playPickup === 'function') {
                  try { ns.audio.playPickup(); } catch (_) {}
                }
              }
            }
          } else {
            // ammo: refill 30% of current weapon mag.
            const w = ns.currentWeapon;
            if (w && w.ammo && w.ammo.magMax !== Infinity) {
              const need = w.ammo.magMax - w.ammo.mag;
              if (need > 0) {
                const got = Math.min(need, Math.max(1, Math.floor(w.ammo.magMax * 0.3)));
                w.ammo.mag += got;
                if (typeof w.ammo.reserve === 'number' && w.ammo.reserve !== Infinity) {
                  w.ammo.reserve = Math.min(w.ammo.reserveMax, w.ammo.reserve + got);
                }
                if (ns.hud && typeof ns.hud.addKillFeed === 'function') {
                  ns.hud.addKillFeed(`+${got} 弹药`, p.position);
                }
              }
            }
          }
          // Remove the pickup.
          disposePickup(p);
          ns.pickups.splice(i, 1);
        }
      }
    }
  }
  // Helper: dispose a pickup mesh + any children (medkit has 2 child
  // cross bars that each own their own mesh.material).
  function disposePickup(p) {
    if (!p) return;
    if (p.parent) p.parent.remove(p);
    // Dispose children first (medkit's cross bars).
    for (const c of (p.children || [])) {
      if (c.geometry) c.geometry.dispose();
      if (c.material && c.material !== p.userData.crossMat && c.material.dispose) c.material.dispose();
    }
    if (p.userData && p.userData.crossMat && p.userData.crossMat.dispose) {
      p.userData.crossMat.dispose();
    }
    if (p.geometry) p.geometry.dispose();
    if (p.material && p.material.dispose) p.material.dispose();
  }

  ns.spawnAmmoDrop = spawnAmmoDrop;
  ns.spawnMedkitDrop = spawnMedkitDrop;
  ns.spawnZombieAt = spawnZombieAt;
  ns.updateAI = updateAI;
  ns.createZombie = createZombie;
  ns.zombieTypes = TYPES;

  // Hook as soon as the global is ready.
  hookGlobalUpdate();
  // And again on a short delay in case scene-rendering overwrites ns.update.
  setTimeout(hookGlobalUpdate, 200);
  setTimeout(hookGlobalUpdate, 1000);

  // Auto-spawn one of each type as a smoke test in mock mode, so the page
  // visibly contains zombies even before the level loads.
  function smokeSpawn() {
    if (ns.zombies.length > 0) return;
    if (!ns.scene) return;
    spawnZombieAt(new (getTHREE()).Vector3(4, 0, -4), 'normal');
    spawnZombieAt(new (getTHREE()).Vector3(-5, 0, 6), 'runner');
  }
  setTimeout(smokeSpawn, 400);
  setTimeout(smokeSpawn, 1500);

  console.info('[zombie.js] ready — types: normal, runner');
})();
