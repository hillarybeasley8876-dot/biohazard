// src/effects/spark.js
// round-13 (art redo): yellow/red hit-spark particles.
//
// Lifecycle:
//   - hit-spark pool: 256 meshes pre-allocated. Each spark is a tiny
//     additive Mesh (PlaneGeometry + CanvasTexture radial gradient)
//     that flies outward from the hit point, fades over 0.5s, then
//     recycles to a "free" slot in the pool.
//   - Triggers:
//     * zombie.on('damage', ...)         → 50-100 yellow/red sparks
//     * zombie.on('damage', head=true)   → 200 white+red sparks (headshot)
//
// We use a pool (not Points) so we can have a per-spark lifetime,
// color, and a per-spark scale, and so we can do additive blending
// without going through the heavier Points/InstancedMesh route.
//
// Why Mesh (not Points/Sprite)?  Sprites in three.js need a separate
// SpriteMaterial and they always face the camera; we want each spark
// to be camera-facing AND additive, which a PlaneGeometry + Mesh +
// AdditiveBlending achieves cheaply with a small quad and a
// pre-baked radial-gradient texture.

import * as THREE from 'three';

// Procedural radial-gradient texture (yellow→red→transparent). Built
// once and shared across all spark meshes.
let _sparkTex = null;
function getSparkTexture() {
  if (_sparkTex) return _sparkTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0.0, 'rgba(255, 240, 160, 1.0)');
  g.addColorStop(0.3, 'rgba(255, 170, 60, 0.95)');
  g.addColorStop(0.6, 'rgba(220, 40, 30, 0.55)');
  g.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  _sparkTex = t;
  return t;
}

// One per scene. Owns the pool, ticks every frame.
export class SparkSystem {
  /**
   * @param {THREE.Scene} scene - parent scene
   * @param {number}      [poolSize=256] - max simultaneous sparks
   */
  constructor(scene, poolSize = 256) {
    this.scene = scene;
    this.poolSize = poolSize;
    this.alive = 0;
    this.sparks = new Array(poolSize);

    const tex = getSparkTexture();
    // Geometry shared across all sparks (one quad).
    const geom = new THREE.PlaneGeometry(0.12, 0.12);
    for (let i = 0; i < poolSize; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        toneMapped: true,
      });
      const m = new THREE.Mesh(geom, mat);
      m.visible = false;
      m.frustumCulled = false;
      m.userData.life = 0;     // time since spawn (seconds)
      m.userData.lifeMax = 0.5;
      m.userData.vel = new THREE.Vector3();
      m.userData.gravity = 1.6;
      m.userData.spin = 0;     // rotation speed
      m.userData.sizeStart = 1;
      m.userData.sizeEnd = 0.4;
      m.userData.color = new THREE.Color();
      scene.add(m);
      this.sparks[i] = m;
    }
  }

  /**
   * Spawn N sparks at `origin` (THREE.Vector3). Each spark gets a
   * random direction, a random life, a random color, and a small
   * initial scale.
   *
   * @param {THREE.Vector3} origin
   * @param {object} [opts]
   * @param {number} [opts.count=60]   - how many sparks to emit
   * @param {number} [opts.speed=3]    - initial radial speed (m/s)
   * @param {number} [opts.life=0.5]   - life time (s)
   * @param {number} [opts.gravity=1.6] - downward accel
   * @param {THREE.Color|number} [opts.color=0xffaa30] - tint
   * @param {number} [opts.size=0.10]  - base quad size
   * @param {boolean} [opts.headshot=false] - headshot doubles count + adds white sparks
   */
  emit(origin, opts = {}) {
    const count = opts.count != null ? opts.count : 60;
    const speed = opts.speed != null ? opts.speed : 3.0;
    const life = opts.life != null ? opts.life : 0.5;
    const gravity = opts.gravity != null ? opts.gravity : 1.6;
    const size = opts.size != null ? opts.size : 0.10;
    const headshot = !!opts.headshot;
    const baseColor = new THREE.Color(opts.color != null ? opts.color : 0xffaa30);

    // Headshot: 2x count, mix in white sparks
    const total = headshot ? count * 2 : count;
    let placed = 0;
    for (let i = 0; i < this.poolSize && placed < total; i++) {
      const s = this.sparks[i];
      if (s.visible) continue;
      s.visible = true;
      s.position.copy(origin);
      // Random spherical direction
      const theta = Math.random() * Math.PI * 2;
      const phi   = Math.acos(2 * Math.random() - 1);
      const sinPhi = Math.sin(phi);
      const dir = new THREE.Vector3(
        sinPhi * Math.cos(theta),
        Math.cos(phi),
        sinPhi * Math.sin(theta),
      );
      const sp = speed * (0.6 + Math.random() * 0.8);
      s.userData.vel.set(dir.x * sp, dir.y * sp + 1.0, dir.z * sp);
      s.userData.life = 0;
      s.userData.lifeMax = life * (0.7 + Math.random() * 0.6);
      s.userData.gravity = gravity;
      s.userData.spin = (Math.random() - 0.5) * 12;
      s.userData.sizeStart = size * (0.9 + Math.random() * 0.5);
      s.userData.sizeEnd = size * 0.2;
      s.scale.setScalar(s.userData.sizeStart);
      // Headshot: every other spark is white instead of base color
      if (headshot && (placed % 2) === 0) {
        s.material.color.setHex(0xffffff);
      } else {
        s.material.color.copy(baseColor);
      }
      s.material.opacity = 1.0;
      s.userData.startRot = Math.random() * Math.PI * 2;
      s.rotation.z = s.userData.startRot;
      placed++;
      this.alive++;
    }
  }

  /**
   * Advance all sparks by dt seconds. Called from the render loop.
   * @param {number} dt
   * @param {THREE.Camera} [camera] - if supplied, sparks face the camera
   */
  update(dt, camera) {
    for (let i = 0; i < this.poolSize; i++) {
      const s = this.sparks[i];
      if (!s.visible) continue;
      s.userData.life += dt;
      const t = s.userData.life / s.userData.lifeMax;
      if (t >= 1) {
        s.visible = false;
        s.material.opacity = 0;
        this.alive--;
        continue;
      }
      // Integrate
      s.userData.vel.y -= s.userData.gravity * dt;
      s.position.x += s.userData.vel.x * dt;
      s.position.y += s.userData.vel.y * dt;
      s.position.z += s.userData.vel.z * dt;
      // Rotation
      s.rotation.z = s.userData.startRot + s.userData.spin * s.userData.life;
      // Fade + shrink
      const fade = 1.0 - t;
      s.material.opacity = fade;
      const sz = s.userData.sizeStart * (1 - t) + s.userData.sizeEnd * t;
      s.scale.setScalar(sz);
      // Face the camera (cheap: just make it a billboard by setting
      // rotation to camera quaternion if we have one). Skip for perf —
      // a flat quad + slight rotation reads as a spark regardless of
      // view angle.
      if (camera) {
        // We can copy camera quaternion (no up-vector math needed for a quad).
        s.quaternion.copy(camera.quaternion);
        // Then add our spin on local Z
        s.rotateOnAxis(new THREE.Vector3(0, 0, 1), s.userData.spin * s.userData.life);
      }
    }
  }

  /**
   * Test helper: how many sparks are currently alive.
   * @returns {number}
   */
  countAlive() {
    let n = 0;
    for (let i = 0; i < this.poolSize; i++) if (this.sparks[i].visible) n++;
    return n;
  }

  dispose() {
    for (const s of this.sparks) {
      this.scene.remove(s);
      s.material.dispose();
    }
    this.sparks = [];
  }
}

// Convenience factory: build a SparkSystem, install it on
// window.FPSGame, and return it. Used by scene.js start().
export function createSparkSystem(scene, poolSize = 256) {
  const sys = new SparkSystem(scene, poolSize);
  return sys;
}
