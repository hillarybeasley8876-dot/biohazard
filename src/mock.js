// src/mock.js
// Standalone test harness for the weapons-and-hud module. When the real
// player.js and zombie.js land, this file should be removed (or simply
// not loaded) — the weapons/hud layer doesn't depend on it.
//
// Provides:
//   - A red "zombie" box that walks in a small circle
//   - A minimal player stub with hp=100 (so the HUD HP bar updates)
//   - A periodic "zombie attack" pulse that calls player.takeDamage(5) —
//     this exercises the damage flash path
//   - A second, "accelerator" zombie for testing 2-knife-hit kills
//
// To use: load index.html, then click "开始游戏" and shoot. The red box
// should lose HP when you hit it. Holding mouse fires auto guns.

// Use the importmap declared in index.html so this module shares the
// SAME Three instance as scene.js / player.js / weapons.js. Mock
// fallback is for isolated unit tests; the importmap is still present.
import * as THREE from 'three';

const FG = (window.FPSGame = window.FPSGame || {});

function waitForScene() {
  return new Promise((resolve) => {
    const check = () => {
      if (FG.scene && FG.camera) resolve();
      else setTimeout(check, 30);
    };
    check();
  });
}

waitForScene().then(() => {
  const scene = FG.scene;
  const camera = FG.camera;

  // ---- Mock player (used only so HUD HP bar has something to read) -----
  const player = {
    hp: 100,
    hpMax: 100,
    takeDamage(amount) {
      this.hp = Math.max(0, this.hp - amount);
      // Trigger HUD damage flash.
      if (FG.hud && FG.hud.showDamageFlash) FG.hud.showDamageFlash(amount / 20);
      if (this.hp <= 0) {
        // Death: show overlay (simple).
        if (FG.hud && FG.hud.showOverlay) {
          FG.hud.showOverlay('任务失败', '僵尸抓住了你');
        }
      }
    },
  };
  FG.player = player;

  // ---- Mock zombie factory --------------------------------------------
  function makeZombie({ x, z, type = 'normal', color = 0xb02020 }) {
    const root = new THREE.Group();
    // Body.
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.6, 1.4, 0.4),
      new THREE.MeshStandardMaterial({ color, roughness: 0.7 })
    );
    body.position.y = 0.9;
    body.castShadow = true;
    root.add(body);
    // Head.
    const head = new THREE.Mesh(
      new THREE.BoxGeometry(0.4, 0.4, 0.4),
      new THREE.MeshStandardMaterial({ color: 0x4a3322, roughness: 0.9 })
    );
    head.position.y = 1.7;
    head.castShadow = true;
    root.add(head);
    root.position.set(x, 0, z);

    const maxHp = type === 'fast' ? 80 : 100;
    const userData = {
      isZombie: true,
      type,
      hp: maxHp,
      maxHp,
      speed: type === 'fast' ? 2.4 : 1.2,
      hitPoint: () => root.position.clone().add(new THREE.Vector3(0, 1.4, 0)),
      takeDamage(amount, hitPoint) {
        this.hp -= amount;
        // Brief red flash.
        body.material.emissive = new THREE.Color(0xff0000);
        setTimeout(() => { body.material.emissive = new THREE.Color(0x000000); }, 80);
        if (this.hp <= 0) {
          this.dead = true;
          // Tip over: rotate 90° and lower.
          root.rotation.z = Math.PI / 2;
          root.position.y = 0.4;
          // After 0.8s, hide.
          setTimeout(() => { root.visible = false; }, 800);
          return true;
        }
        return false;
      },
      dead: false,
    };
    root.userData = userData;
    scene.add(root);
    return root;
  }

  // ---- A pair of test zombies -----------------------------------------
  const z1 = makeZombie({ x: 0, z: -4, type: 'normal' });
  const z2 = makeZombie({ x: 3, z: -5, type: 'fast', color: 0xcc4040 });

  FG.zombies = [z1, z2];
  FG.spawnZombieAt = (pos, type = 'normal') => {
    const z = makeZombie({ x: pos.x, z: pos.z, type });
    FG.zombies.push(z);
    return z;
  };

  // ---- Mock AI: orbit a fixed center, attack when close ----------------
  const orbitCenter = new THREE.Vector3(0, 0, -4);
  const orbitRadius = 2.5;
  const orbitSpeed = 0.6;
  let t = 0;
  const tmp = new THREE.Vector3();
  function updateZombies(dt) {
    t += dt;
    for (const z of FG.zombies) {
      if (!z.userData || z.userData.dead) continue;
      const u = z.userData;
      // Orbit if zombie #1; zombie #2 charges at player.
      if (z === z1) {
        const ang = t * orbitSpeed;
        z.position.x = orbitCenter.x + Math.cos(ang) * orbitRadius;
        z.position.z = orbitCenter.z + Math.sin(ang) * orbitRadius;
        // Face direction of motion.
        z.rotation.y = -ang + Math.PI / 2;
      } else {
        // Move toward the camera.
        tmp.set(camera.position.x, 0, camera.position.z);
        const toCam = tmp.clone().sub(z.position).setY(0);
        const dist = toCam.length();
        if (dist > 1.5) {
          toCam.normalize();
          z.position.addScaledVector(toCam, u.speed * dt);
          z.rotation.y = Math.atan2(toCam.x, toCam.z);
        } else {
          // Attack! Once per second per zombie.
          u.attackCd = (u.attackCd || 0) - dt;
          if (u.attackCd <= 0) {
            u.attackCd = 1.0;
            player.takeDamage(8);
          }
        }
      }
    }
  }
  FG.updateAI = updateZombies;

  // ---- Wire weapons.update into the scene's render loop ---------------
  // scene.js already calls FG.update(dt) before render. We just need to
  // also pump weapons.update which the wrapped FG.update now does. So
  // the only thing left is the AI tick. Hook it via a small post-update.
  const origSceneUpdate = FG.update;
  FG.update = function (dt) {
    origSceneUpdate && origSceneUpdate(dt);
    updateZombies(dt);
  };

  console.log('[mock] Standalone test scene ready — click "开始游戏" to lock pointer and shoot.');
});
