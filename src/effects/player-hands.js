// src/effects/player-hands.js
// round-13 (art redo): first-person hands visible at the bottom of
// the screen. A hand-group is parented to the camera and idle
// bobs, fires recoil-kicks, and switches up when changing weapon.
//
// Geometry is built from Three.js primitives — two box-gloves
// (palms + fingers hinted by 2 thin boxes per hand) and a wrist
// guard. Textures are procedural canvas (dark grey leather +
// orange stitch lines). We don't use external models.
//
// Animation API:
//   - .tick(dt, ctx)       — call once per frame
//   - .recoil()            — call when the player fires
//   - .switchAnim()        — call when the player switches weapons
//
// ctx (optional) may include:
//   - isMoving: bool   (walking/running)
//   - speed:    number (m/s) — used to scale bob amplitude
//   - isFiring: bool  (currently holding trigger)

import * as THREE from 'three';

function makeGloveTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  // Dark grey base
  ctx.fillStyle = '#2a2a2a';
  ctx.fillRect(0, 0, 128, 128);
  // Highlight on top
  const g = ctx.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0, 'rgba(70, 70, 70, 0.5)');
  g.addColorStop(1, 'rgba(20, 20, 20, 0.2)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  // Stitch lines (orange)
  ctx.strokeStyle = 'rgba(220, 130, 50, 0.55)';
  ctx.lineWidth = 1.4;
  for (let i = 0; i < 8; i++) {
    ctx.beginPath();
    ctx.moveTo(8, 14 + i * 14);
    ctx.lineTo(120, 14 + i * 14);
    ctx.stroke();
  }
  // Grime
  for (let i = 0; i < 200; i++) {
    ctx.fillStyle = `rgba(0,0,0,${0.05 + Math.random() * 0.15})`;
    ctx.fillRect(Math.random() * 128, Math.random() * 128, 2, 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

let _gloveTex = null;
function getGloveTexture() {
  if (_gloveTex) return _gloveTex;
  _gloveTex = makeGloveTexture();
  return _gloveTex;
}

function makeHand() {
  // Build a hand mesh: palm (Box) + 4 finger boxes (thin)
  const g = new THREE.Group();
  const tex = getGloveTexture();
  const mat = new THREE.MeshStandardMaterial({
    map: tex, color: 0xffffff, roughness: 0.7, metalness: 0.05,
  });
  // Palm
  const palm = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.13, 0.04), mat);
  palm.position.set(0, 0, 0);
  g.add(palm);
  // Thumb
  const thumb = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.05, 0.04), mat);
  thumb.position.set(-0.05, -0.02, 0.03);
  g.add(thumb);
  // 4 fingers (skinny boxes fanning out)
  for (let i = 0; i < 4; i++) {
    const f = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.07, 0.02), mat);
    f.position.set(-0.025 + i * 0.018, 0.09, 0.005);
    g.add(f);
  }
  // Wrist guard (the cuff of the glove)
  const cuff = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.04, 0.05), mat);
  cuff.position.set(0, -0.08, 0);
  g.add(cuff);
  return g;
}

export class PlayerHands {
  /**
   * @param {THREE.Camera} camera - the FPS camera (we parent to it)
   */
  constructor(camera) {
    this.camera = camera;
    this.group = new THREE.Group();
    this.group.name = 'PlayerHands';
    // Default transform: hands sit in the lower-right of the view
    this.basePos = new THREE.Vector3(0.18, -0.28, -0.42);
    this.group.position.copy(this.basePos);
    // Slight inward roll so the hands look like they're holding a gun
    this.group.rotation.set(-0.12, -0.32, 0.06);
    camera.add(this.group);

    // Build two hands
    this.handR = makeHand();
    this.handR.position.set(0, 0, 0);
    this.handR.rotation.set(0, 0, 0);
    this.group.add(this.handR);

    this.handL = makeHand();
    this.handL.position.set(-0.18, 0.02, 0.04);
    this.handL.rotation.set(0, 0, 0.18);
    this.group.add(this.handL);

    // Animation state
    this.t = 0;                  // running clock
    this.recoilAmt = 0;          // 0..1, decays (named to avoid clash with recoil() method)
    this.recoilTimer = 0;        // how long since last shot
    this.switchT = 0;            // 0..1 → 0 = idle, 1 = fully raised
    this.switchTarget = 0;       // 0 = idle, 1 = raised (then back to 0)
    this.bobPhase = 0;           // walk bob
  }

  /**
   * Call when the player fires — small kick back.
   */
  recoil() {
    this.recoilAmt = 1.0;
  }

  /**
   * Call when the player switches weapons — hand rises out of view
   * for a beat, then drops back down.
   */
  switchAnim() {
    this.switchTarget = 1;
  }

  /**
   * Per-frame tick. ctx is optional; if absent, the hands will
   * just idle with a gentle breath.
   *
   * @param {number} dt
   * @param {object} [ctx]
   * @param {boolean} [ctx.isMoving]
   * @param {number}  [ctx.speed]
   */
  tick(dt, ctx) {
    ctx = ctx || {};
    this.t += dt;
    this.bobPhase += dt * (ctx.isMoving ? 6.0 : 0.0);

    // Recoil: kicks the hands back along +Z (toward camera), then
    // springs back. ~0.1s settle.
    this.recoilAmt = Math.max(0, this.recoilAmt - dt * 10);
    const recoilZ = this.recoilAmt * 0.04;

    // Switch anim: hands rise up by 0.3 along +Y for 0.25s, hold
    // 0.15s, drop back in 0.25s. Implemented as a one-shot timer.
    let switchY = 0;
    if (this.switchTarget > 0) {
      this.switchT += dt;
      const dur = 0.7;
      if (this.switchT < dur) {
        // Triangle wave: 0..0.35 rising, 0.35..0.7 falling
        const half = 0.35;
        if (this.switchT < half) {
          switchY = 0.3 * (this.switchT / half);
        } else {
          switchY = 0.3 * (1 - (this.switchT - half) / half);
        }
      } else {
        this.switchT = 0;
        this.switchTarget = 0;
      }
    }

    // Breathing / walk bob: ±0.02m on Y at 0.5Hz when idle, 1.2Hz
    // when moving (with bigger amplitude).
    const bobFreq = ctx.isMoving ? 6.0 : 0.5;
    const bobAmp  = ctx.isMoving ? 0.018 : 0.012;
    const bobY = Math.sin(this.bobPhase) * bobAmp;
    const bobX = Math.cos(this.bobPhase * 0.5) * (ctx.isMoving ? 0.005 : 0.002);

    // Apply: group.position = basePos + offsets
    this.group.position.set(
      this.basePos.x + bobX,
      this.basePos.y + bobY + switchY,
      this.basePos.z + recoilZ,
    );
  }

  dispose() {
    if (this.group.parent) this.group.parent.remove(this.group);
    this.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        if (Array.isArray(o.material)) o.material.forEach((mm) => mm.dispose());
        else o.material.dispose();
      }
    });
  }
}
