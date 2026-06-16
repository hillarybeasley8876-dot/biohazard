// src/effects/blood.js
// round-13 (art redo): red blood-burst particles + blood-pool plane
// pooling. Two pieces:
//
//   1. BloodParticleSystem — additive-friendly red fog particles
//      that fly outward in a sphere and fall under gravity. 1.5s
//      lifetime, 300 particles per burst (headshot ×2).
//
//   2. BloodPoolManager — pool of static PlaneGeometry decals
//      (the red "puddle" that lives on the floor after a zombie
//      dies). Capped at 60 to keep the floor from accumulating
//      hundreds of decals; oldest is recycled when full.
//
// Why a separate file?  The two systems are independent (the
// particles are short-lived FX, the pool is a long-lived world
// element) and keeping them in separate classes makes both easier
// to test and tune.

import * as THREE from 'three';

let _bloodTex = null;
function getBloodTexture() {
  if (_bloodTex) return _bloodTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0.0, 'rgba(180, 16, 16, 0.95)');
  g.addColorStop(0.5, 'rgba(120, 8, 8, 0.65)');
  g.addColorStop(1.0, 'rgba(60, 4, 4, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  _bloodTex = t;
  return t;
}

// ----------------------------------------------------------------------------
// 1. Blood particle system (transient)
// ----------------------------------------------------------------------------
export class BloodParticleSystem {
  /**
   * @param {THREE.Scene} scene
   * @param {number}      [poolSize=600]
   */
  constructor(scene, poolSize = 600) {
    this.scene = scene;
    this.poolSize = poolSize;
    this.sparks = new Array(poolSize);
    this.alive = 0;

    const tex = getBloodTexture();
    const geom = new THREE.PlaneGeometry(0.18, 0.18);
    for (let i = 0; i < poolSize; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: true,
      });
      const m = new THREE.Mesh(geom, mat);
      m.visible = false;
      m.frustumCulled = false;
      m.userData.life = 0;
      m.userData.lifeMax = 1.5;
      m.userData.vel = new THREE.Vector3();
      m.userData.spin = 0;
      m.userData.sizeStart = 1;
      m.userData.sizeEnd = 0.5;
      scene.add(m);
      this.sparks[i] = m;
    }
  }

  /**
   * Emit a blood-burst of `count` particles at `origin`. Each
   * particle gets a hemispherical velocity (mostly +Y, some -X/+X
   * spray) and falls under gravity. The shape is "a gout of blood
   * erupting upward and outward" — recognizable in FPS games.
   *
   * @param {THREE.Vector3} origin
   * @param {object} [opts]
   * @param {number} [opts.count=300]
   * @param {boolean} [opts.headshot=false] - if true, doubles count
   */
  burst(origin, opts = {}) {
    const count = opts.count != null ? opts.count : 300;
    const headshot = !!opts.headshot;
    const total = headshot ? count * 2 : count;
    let placed = 0;
    for (let i = 0; i < this.poolSize && placed < total; i++) {
      const s = this.sparks[i];
      if (s.visible) continue;
      s.visible = true;
      s.position.copy(origin);
      // Hemispherical "splash up" velocity: more vertical, less
      // horizontal. Use a cos-weighted distribution for a
      // teardrop shape.
      const theta = Math.random() * Math.PI * 2;
      const r     = 0.4 + Math.random() * 1.0;
      const dir = new THREE.Vector3(
        Math.cos(theta) * r,
        1.2 + Math.random() * 1.8,        // strong upward bias
        Math.sin(theta) * r,
      );
      s.userData.vel.copy(dir);
      s.userData.life = 0;
      s.userData.lifeMax = 1.2 + Math.random() * 0.6;     // 1.2-1.8s
      s.userData.gravity = 0.4;                          // slow fall
      s.userData.spin = (Math.random() - 0.5) * 6;
      const sz = 0.8 + Math.random() * 0.6;
      s.userData.sizeStart = sz;
      s.userData.sizeEnd = sz * 0.3;
      s.scale.setScalar(sz);
      s.material.opacity = 0.95;
      placed++;
      this.alive++;
    }
  }

  /**
   * Advance all blood particles by dt seconds.
   * @param {number} dt
   */
  update(dt) {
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
      s.userData.vel.y -= s.userData.gravity * dt;
      s.position.x += s.userData.vel.x * dt;
      s.position.y += s.userData.vel.y * dt;
      s.position.z += s.userData.vel.z * dt;
      // Drag — blood is thick, slows down quickly
      s.userData.vel.x *= 0.95;
      s.userData.vel.z *= 0.95;
      // Fade out
      const fade = (1 - t) * (1 - t);  // ease-out
      s.material.opacity = fade * 0.95;
      const sz = s.userData.sizeStart * (1 - t) + s.userData.sizeEnd * t;
      s.scale.setScalar(sz);
    }
  }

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

// ----------------------------------------------------------------------------
// 2. Blood pool manager (persistent decals on the floor)
// ----------------------------------------------------------------------------
let _poolTex = null;
function getPoolTexture() {
  if (_poolTex) return _poolTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  // 3 overlapping radial blobs → irregular shape
  for (let i = 0; i < 4; i++) {
    const x = 30 + Math.random() * 68;
    const y = 30 + Math.random() * 68;
    const r = 26 + Math.random() * 28;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(120, 10, 10, 0.95)');
    g.addColorStop(0.6, 'rgba(70, 6, 6, 0.55)');
    g.addColorStop(1, 'rgba(40, 4, 4, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // 6 satellite drops
  for (let i = 0; i < 6; i++) {
    const x = Math.random() * 128;
    const y = Math.random() * 128;
    const r = 3 + Math.random() * 8;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(120, 10, 10, 0.85)');
    g.addColorStop(1, 'rgba(70, 6, 6, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  _poolTex = t;
  return t;
}

export class BloodPoolManager {
  /**
   * @param {THREE.Scene} scene
   * @param {number}      [maxPools=60] - hard cap; oldest is recycled
   */
  constructor(scene, maxPools = 60) {
    this.scene = scene;
    this.maxPools = maxPools;
    this.pools = [];   // array of { mesh, spawnTime, life }
    this._geom = new THREE.PlaneGeometry(1, 1);
  }

  /**
   * Spawn a blood pool at world position. Reuses the oldest pool
   * if the cap is reached.
   *
   * @param {THREE.Vector3} pos - world position (we use .x and .z)
   * @param {object}        [opts]
   * @param {number}        [opts.radius=0.6] - pool diameter (m)
   * @param {number}        [opts.life=600]   - persistence (s); 10 min default
   * @returns {THREE.Mesh} the pool mesh (so tests can inspect it)
   */
  spawn(pos, opts = {}) {
    const radius = opts.radius != null ? opts.radius : 0.6;
    const life = opts.life != null ? opts.life : 600;
    const tex = getPoolTexture();
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this._geom, mat);
    mesh.position.set(pos.x, 0.015, pos.z);
    mesh.scale.setScalar(radius);
    mesh.rotation.x = -Math.PI / 2;
    mesh.rotation.z = Math.random() * Math.PI * 2;
    mesh.userData.spawnTime = (typeof performance !== 'undefined') ? performance.now() / 1000 : Date.now() / 1000;
    mesh.userData.life = life;
    this.scene.add(mesh);
    this.pools.push(mesh);

    // Recycle oldest if cap reached
    if (this.pools.length > this.maxPools) {
      const old = this.pools.shift();
      if (old.parent) old.parent.remove(old);
      old.material.dispose();
    }
    return mesh;
  }

  /**
   * Per-frame tick: age pools and remove expired ones. Cheap O(n).
   * @param {number} dt
   */
  update(dt) {
    const now = (typeof performance !== 'undefined') ? performance.now() / 1000 : Date.now() / 1000;
    for (let i = this.pools.length - 1; i >= 0; i--) {
      const p = this.pools[i];
      if (now - p.userData.spawnTime > p.userData.life) {
        if (p.parent) p.parent.remove(p);
        p.material.dispose();
        this.pools.splice(i, 1);
      }
    }
  }

  count() { return this.pools.length; }

  dispose() {
    for (const p of this.pools) {
      if (p.parent) p.parent.remove(p);
      p.material.dispose();
    }
    this.pools = [];
  }
}
