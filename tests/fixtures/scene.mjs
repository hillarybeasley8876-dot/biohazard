// scene.js — Three.js scene + bio-lab map for the FPS game
// Style: inspired by CF / ShengSiJi (生死狙击/穿越火线) biohazard mode —
// dark cold-green/grey, decayed concrete, flickering ceiling lamps, fog.
//
// All geometry is built from Three.js primitives + procedurally-generated
// Canvas textures. No external models, no external image assets.

import * as THREE from './__three_stub.js';
import { PointerLockControls } from './__plc_stub.js';

// ----------------------------------------------------------------------------
// Boot namespace — must exist BEFORE this module evaluates so the rest of the
// game (player, weapons, hud) can attach to it.
// ----------------------------------------------------------------------------
window.FPSGame = window.FPSGame || {};

// Expose the same Three instance on `window.THREE` so peer modules (weapons.js,
// hud.js, player.js, zombie.js) that import the addon/legacy global get the
// same constructor identity. This prevents the classic dual-bundle problem
// where `new THREE.Mesh(...)` from one copy fails `instanceof` checks on
// classes from another.
window.THREE = THREE;

// ----------------------------------------------------------------------------
// Tiny helpers
// ----------------------------------------------------------------------------
function rng(seed) {
  // Mulberry32 — deterministic so textures don't reshuffle on reload
  let s = seed >>> 0;
  return function () {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const RAND = rng(0xB10B12);

function pick(arr) { return arr[Math.floor(RAND() * arr.length)]; }
function rand(min, max) { return min + RAND() * (max - min); }

// ----------------------------------------------------------------------------
// Procedural texture factories (Canvas → CanvasTexture). All return a
// CanvasTexture with sRGB color space so the cold-green tint reads correctly.
// ----------------------------------------------------------------------------
function makeFloorTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const ctx = c.getContext('2d');
  // base dirty concrete
  const grad = ctx.createLinearGradient(0, 0, 1024, 1024);
  grad.addColorStop(0, '#3a4036');
  grad.addColorStop(1, '#2c2f29');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 1024);
  // large tile grid (round-2 art P1-5: randomly offset ~30% of the lines
  // by 1-2px to break the perfect regularity, and add a few "patchwork"
  // tiles with a different shade).
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.lineWidth = 3;
  for (let i = 0; i <= 8; i++) {
    const offX = (RAND() < 0.3) ? (RAND() < 0.5 ? 1 : -1) * (1 + RAND()) : 0;
    const offY = (RAND() < 0.3) ? (RAND() < 0.5 ? 1 : -1) * (1 + RAND()) : 0;
    ctx.beginPath(); ctx.moveTo(i * 128 + offX, 0); ctx.lineTo(i * 128 + offX, 1024); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i * 128 + offY); ctx.lineTo(1024, i * 128 + offY); ctx.stroke();
  }
  // Patchwork tiles — 6 of the 64 grid cells get a lighter or darker fill.
  for (let k = 0; k < 6; k++) {
    const cx = Math.floor(RAND() * 8) * 128;
    const cy = Math.floor(RAND() * 8) * 128;
    const isLight = RAND() < 0.5;
    ctx.fillStyle = isLight ? 'rgba(140,150,128,0.18)' : 'rgba(20,24,18,0.32)';
    ctx.fillRect(cx, cy, 128, 128);
    // A thin double border to suggest a replaced panel.
    ctx.strokeStyle = isLight ? 'rgba(220,230,200,0.25)' : 'rgba(0,0,0,0.5)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(cx + 3, cy + 3, 122, 122);
  }
  // fine grime
  for (let i = 0; i < 4000; i++) {
    const x = RAND() * 1024, y = RAND() * 1024;
    const a = 0.05 + RAND() * 0.2;
    ctx.fillStyle = `rgba(${20 + RAND() * 40 | 0},${30 + RAND() * 40 | 0},${20 + RAND() * 30 | 0},${a})`;
    ctx.fillRect(x, y, 1 + RAND() * 2, 1 + RAND() * 2);
  }
  // blood splatters
  for (let i = 0; i < 18; i++) {
    const x = RAND() * 1024, y = RAND() * 1024;
    const r = 20 + RAND() * 60;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(110, 12, 12, 0.85)');
    g.addColorStop(0.5, 'rgba(70, 8, 8, 0.4)');
    g.addColorStop(1, 'rgba(40, 4, 4, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    // blob with satellites
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    for (let j = 0; j < 6; j++) {
      const sx = x + Math.cos(RAND() * Math.PI * 2) * r * (0.6 + RAND() * 0.8);
      const sy = y + Math.sin(RAND() * Math.PI * 2) * r * (0.6 + RAND() * 0.8);
      const sr = r * (0.15 + RAND() * 0.35);
      ctx.beginPath(); ctx.arc(sx, sy, sr, 0, Math.PI * 2); ctx.fill();
    }
  }
  // scratches
  ctx.strokeStyle = 'rgba(20,20,20,0.5)';
  for (let i = 0; i < 80; i++) {
    ctx.lineWidth = 1 + RAND() * 1.5;
    ctx.beginPath();
    const x = RAND() * 1024, y = RAND() * 1024;
    const len = 30 + RAND() * 120;
    const ang = RAND() * Math.PI * 2;
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 6);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeWallTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const ctx = c.getContext('2d');
  // base — sickly green-grey
  const grad = ctx.createLinearGradient(0, 0, 512, 512);
  grad.addColorStop(0, '#4a5048');
  grad.addColorStop(1, '#3a4036');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);
  // brickwork
  ctx.strokeStyle = 'rgba(20,20,18,0.6)';
  ctx.lineWidth = 2;
  const rows = 8, cols = 4;
  for (let r = 0; r <= rows; r++) {
    const y = (r / rows) * 512;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(512, y); ctx.stroke();
  }
  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * 64;
    for (let cc = -1; cc <= cols; cc++) {
      const x = cc * 128 + offset;
      ctx.beginPath(); ctx.moveTo(x, (r / rows) * 512); ctx.lineTo(x, ((r + 1) / rows) * 512); ctx.stroke();
    }
  }
  // grime + drips
  for (let i = 0; i < 2000; i++) {
    const x = RAND() * 512, y = RAND() * 512;
    const a = 0.05 + RAND() * 0.25;
    ctx.fillStyle = `rgba(${10 + RAND() * 30 | 0},${15 + RAND() * 30 | 0},${10 + RAND() * 25 | 0},${a})`;
    ctx.fillRect(x, y, 1 + RAND() * 3, 1 + RAND() * 3);
  }
  // vertical drips (water stains)
  for (let i = 0; i < 30; i++) {
    const x = RAND() * 512;
    const w = 4 + RAND() * 12;
    const g = ctx.createLinearGradient(x, 0, x, 200);
    g.addColorStop(0, 'rgba(20,28,22,0.5)');
    g.addColorStop(1, 'rgba(20,28,22,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, w, 200);
  }
  // blood streaks
  for (let i = 0; i < 8; i++) {
    const x = 30 + RAND() * 452;
    const h = 80 + RAND() * 200;
    const w = 2 + RAND() * 4;
    const g = ctx.createLinearGradient(x, 0, x, h);
    g.addColorStop(0, 'rgba(80, 6, 6, 0.7)');
    g.addColorStop(1, 'rgba(60, 4, 4, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, w, h);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeCeilingTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#2a2e26';
  ctx.fillRect(0, 0, 256, 256);
  // panel grid
  ctx.strokeStyle = 'rgba(0,0,0,0.7)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= 4; i++) {
    ctx.beginPath(); ctx.moveTo(i * 64, 0); ctx.lineTo(i * 64, 256); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i * 64); ctx.lineTo(256, i * 64); ctx.stroke();
  }
  // water stains
  for (let i = 0; i < 30; i++) {
    const x = RAND() * 256, y = RAND() * 256;
    const r = 10 + RAND() * 30;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(15,18,12,0.6)');
    g.addColorStop(1, 'rgba(15,18,12,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  // grime
  for (let i = 0; i < 800; i++) {
    ctx.fillStyle = `rgba(${20 + RAND() * 20 | 0},${25 + RAND() * 20 | 0},${18 + RAND() * 20 | 0},${0.1 + RAND() * 0.3})`;
    ctx.fillRect(RAND() * 256, RAND() * 256, 2, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 8);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeCrateTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  // base — stained wood
  ctx.fillStyle = '#5a4a30';
  ctx.fillRect(0, 0, 256, 256);
  // wood grain
  for (let i = 0; i < 60; i++) {
    const y = RAND() * 256;
    ctx.strokeStyle = `rgba(${30 + RAND() * 30 | 0},${20 + RAND() * 20 | 0},${10},${0.3 + RAND() * 0.4})`;
    ctx.lineWidth = 0.5 + RAND() * 1.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    for (let x = 0; x <= 256; x += 16) {
      ctx.lineTo(x, y + Math.sin(x * 0.05) * 2);
    }
    ctx.stroke();
  }
  // slat lines (crate planks)
  ctx.strokeStyle = 'rgba(0,0,0,0.6)';
  ctx.lineWidth = 3;
  for (let i = 1; i < 4; i++) {
    ctx.beginPath(); ctx.moveTo(0, i * 64); ctx.lineTo(256, i * 64); ctx.stroke();
  }
  // metal corners
  ctx.fillStyle = '#2a2a28';
  ctx.fillRect(0, 0, 24, 24);
  ctx.fillRect(232, 0, 24, 24);
  ctx.fillRect(0, 232, 24, 24);
  ctx.fillRect(232, 232, 24, 24);
  // stencil
  ctx.fillStyle = 'rgba(140,30,30,0.7)';
  ctx.font = 'bold 28px monospace';
  ctx.fillText('BIO', 30, 50);
  ctx.fillText('HAZARD', 30, 78);
  // stains
  for (let i = 0; i < 6; i++) {
    const x = RAND() * 256, y = RAND() * 256, r = 8 + RAND() * 20;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(40,25,15,0.7)');
    g.addColorStop(1, 'rgba(40,25,15,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeBarrelTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const ctx = c.getContext('2d');
  // base — dirty olive
  ctx.fillStyle = '#4a4a32';
  ctx.fillRect(0, 0, 256, 256);
  // metal bands
  ctx.fillStyle = '#2a2a1c';
  ctx.fillRect(0, 30, 256, 8);
  ctx.fillRect(0, 218, 256, 8);
  // rust
  for (let i = 0; i < 30; i++) {
    const x = RAND() * 256, y = 30 + RAND() * 196;
    const r = 4 + RAND() * 18;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(120,55,20,0.7)');
    g.addColorStop(1, 'rgba(80,30,10,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  // biohazard symbol
  ctx.fillStyle = 'rgba(180,40,40,0.8)';
  ctx.font = 'bold 40px sans-serif';
  ctx.fillText('☣', 100, 145);
  // label
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.font = 'bold 14px monospace';
  ctx.fillText('TOXIC', 70, 105);
  ctx.fillText('WASTE', 70, 122);
  // grime
  for (let i = 0; i < 600; i++) {
    ctx.fillStyle = `rgba(${20 + RAND() * 20 | 0},${20 + RAND() * 20 | 0},${15 + RAND() * 15 | 0},${0.1 + RAND() * 0.3})`;
    ctx.fillRect(RAND() * 256, RAND() * 256, 2, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makePipeTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#3a3a36';
  ctx.fillRect(0, 0, 128, 128);
  // rust patches
  for (let i = 0; i < 12; i++) {
    const x = RAND() * 128, y = RAND() * 128, r = 6 + RAND() * 20;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(100,40,15,0.7)');
    g.addColorStop(1, 'rgba(60,20,5,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  // grime
  for (let i = 0; i < 400; i++) {
    ctx.fillStyle = `rgba(0,0,0,${0.1 + RAND() * 0.3})`;
    ctx.fillRect(RAND() * 128, RAND() * 128, 1, 1);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ----------------------------------------------------------------------------
// Geometry/material factories — they all return Three.js objects ready to drop
// into the scene.
// ----------------------------------------------------------------------------
function makeFloor() {
  const tex = makeFloorTexture();
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    color: 0x9aa390,
    roughness: 0.95,
    metalness: 0.05,
  });
  // round-7 expand-map: floor enlarged from 80x80 to 200x200 (textures wrap)
  // and the visible playable area is the inner 100x100 box.
  const geo = new THREE.PlaneGeometry(200, 200, 1, 1);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.receiveShadow = true;
  return mesh;
}

function makeCeiling() {
  const tex = makeCeilingTexture();
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    color: 0x808478,
    roughness: 0.95,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  // round-7 expand-map: ceiling tracks the floor size.
  const geo = new THREE.PlaneGeometry(200, 200);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = 6.5;
  mesh.rotation.x = Math.PI / 2;
  mesh.receiveShadow = true;
  return mesh;
}

function makeWall({ w, h, d, withHole = null, holeSize = 2 }) {
  // Builds a wall with an optional rectangular hole in the middle (for doorways
  // and breach holes). For walls that are just solid, we use a thin Box.
  if (!withHole) {
    const mat = new THREE.MeshStandardMaterial({
      map: makeWallTexture(),
      color: 0xb0b6a8,
      roughness: 0.9,
      metalness: 0.0,
    });
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.castShadow = m.receiveShadow = true;
    return m;
  }
  // Wall with hole — 4 boxes around the opening
  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({
    map: makeWallTexture(),
    color: 0xb0b6a8,
    roughness: 0.9,
    metalness: 0.0,
  });
  const hh = (h - holeSize) / 2;
  const wwL = (w - holeSize) / 2;
  // top
  const top = new THREE.Mesh(new THREE.BoxGeometry(w, hh, d), mat);
  top.position.set(0, h - hh / 2, 0);
  // left
  const left = new THREE.Mesh(new THREE.BoxGeometry(wwL, holeSize, d), mat);
  left.position.set(-(w / 2) + wwL / 2, hh, 0);
  // right
  const right = new THREE.Mesh(new THREE.BoxGeometry(wwL, holeSize, d), mat);
  right.position.set((w / 2) - wwL / 2, hh, 0);
  // bottom
  const bot = new THREE.Mesh(new THREE.BoxGeometry(w, hh, d), mat);
  bot.position.set(0, hh / 2, 0);
  [top, left, right, bot].forEach(m => {
    m.castShadow = m.receiveShadow = true;
    group.add(m);
  });
  return group;
}

function makeCrate({ size = 1.2 } = {}) {
  const mat = new THREE.MeshStandardMaterial({
    map: makeCrateTexture(),
    color: 0xc6b896,
    roughness: 0.85,
    metalness: 0.05,
  });
  const m = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), mat);
  m.castShadow = m.receiveShadow = true;
  return m;
}

function makeBarrel() {
  const tex = makeBarrelTexture();
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    color: 0xb6b696,
    roughness: 0.7,
    metalness: 0.4,
  });
  const grp = new THREE.Group();
  // body
  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(0.4, 0.4, 1.1, 16),
    mat
  );
  body.position.y = 0.55;
  body.castShadow = body.receiveShadow = true;
  grp.add(body);
  // top cap (slightly darker)
  const capMat = new THREE.MeshStandardMaterial({ color: 0x2c2a20, roughness: 0.6, metalness: 0.6 });
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.05, 16), capMat);
  cap.position.y = 1.12;
  grp.add(cap);
  return grp;
}

function makePipe({ length = 6, radius = 0.15, axis = 'x' } = {}) {
  const mat = new THREE.MeshStandardMaterial({
    map: makePipeTexture(),
    color: 0x808478,
    roughness: 0.6,
    metalness: 0.6,
  });
  const grp = new THREE.Group();
  const pipe = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius, length, 12),
    mat
  );
  if (axis === 'x') pipe.rotation.z = Math.PI / 2;
  else if (axis === 'z') pipe.rotation.x = Math.PI / 2;
  pipe.castShadow = pipe.receiveShadow = true;
  grp.add(pipe);

  // Round-2 art P1-4: rivet dots every 0.8m along the pipe length, on the
  // top side. Adds visible silhouette to the otherwise featureless tube.
  const rivetMat = new THREE.MeshStandardMaterial({ color: 0x1a1a18, roughness: 0.4, metalness: 0.9 });
  const step = 0.8;
  const count = Math.max(1, Math.floor(length / step));
  for (let i = 1; i < count; i++) {
    const t = -length / 2 + (length / count) * i;
    const r = new THREE.Mesh(new THREE.SphereGeometry(radius * 0.35, 6, 6), rivetMat);
    if (axis === 'x')      r.position.set(t,  radius * 1.05, 0);
    else if (axis === 'z') r.position.set(0,  radius * 1.05, t);
    else                   r.position.set(0,  t, 0);
    grp.add(r);
  }

  // joints
  const jointMat = new THREE.MeshStandardMaterial({ color: 0x2a2a26, roughness: 0.5, metalness: 0.7 });
  for (let s = -1; s <= 1; s += 2) {
    const j = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 1.5, radius * 1.5, 0.18, 12),
      jointMat
    );
    if (axis === 'x') {
      j.position.x = s * length / 2;
      j.rotation.z = Math.PI / 2;
    } else if (axis === 'z') {
      j.position.z = s * length / 2;
      j.rotation.x = Math.PI / 2;
    } else {
      j.position.y = s * length / 2;
    }
    grp.add(j);
  }
  return grp;
}

function makeLowWall({ w, h = 1.0, d = 0.3 }) {
  const mat = new THREE.MeshStandardMaterial({
    map: makeWallTexture(),
    color: 0x9ea294,
    roughness: 0.9,
  });
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.castShadow = m.receiveShadow = true;
  return m;
}

function makeBreachWall({ w, h, d }) {
  // Wall with a jagged "blown out" hole in the middle — multiple boxes
  // representing remaining fragments.
  const mat = new THREE.MeshStandardMaterial({
    map: makeWallTexture(),
    color: 0x9ea294,
    roughness: 0.9,
  });
  const grp = new THREE.Group();
  const fragCount = 6;
  for (let i = 0; i < fragCount; i++) {
    const fw = 0.4 + RAND() * 0.9;
    const fh = 0.4 + RAND() * 0.9;
    const f = new THREE.Mesh(new THREE.BoxGeometry(fw, fh, d), mat);
    const r = 0.6 + RAND() * 1.4;
    const a = RAND() * Math.PI * 2;
    f.position.set(Math.cos(a) * r, 0.5 + Math.sin(a) * 0.4 + (RAND() - 0.5) * 0.6, (RAND() - 0.5) * 0.1);
    f.rotation.z = (RAND() - 0.5) * 0.3;
    f.castShadow = f.receiveShadow = true;
    grp.add(f);
  }
  return grp;
}

function makeCeilingLamp({ color = 0xfff2c2 } = {}) {
  const grp = new THREE.Group();
  const housingMat = new THREE.MeshStandardMaterial({ color: 0x3a3a36, roughness: 0.7, metalness: 0.4 });
  const housing = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.15, 0.6), housingMat);
  housing.position.y = 0;
  grp.add(housing);
  const bulbMat = new THREE.MeshStandardMaterial({
    color, emissive: new THREE.Color(color), emissiveIntensity: 1.6,
    roughness: 0.4, metalness: 0.0,
  });
  const bulb = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.05, 0.5), bulbMat);
  bulb.position.y = -0.08;
  grp.add(bulb);
  return grp;
}

// ----------------------------------------------------------------------------
// World assembly — expanded Bio-Lab complex (round-7 expand-map, 100x100).
//   Layout (top-down, Z+ is forward / north, X+ is east):
//
//     N (+Z, forward)
//     ^
//     |          ┌────── north corridor (12×12) ──────┐
//     |          │                                       │
//     |   west    ┌──────── MAIN BUILDING (30×30) ───────┐ ─────── east wing (22×30) ───────┐
//     |   wing    │  lobby (NW)  ·  stairs (NE)          │  warehouse (22 wide ×             │
//     |  (lab)    │  server (SW) ·  office (SE)          │  30 deep) — crates/shelves        │
//     |  15×30    └──────────────────────────────────────┘ ─────────────────────────────────┘
//     |   -37..-22              -15..+15                     +15..+37
//     |                              (center 0,0)
//     +───────────────────────────────────────────────────────────> E (+X, right)
//
//   Outer footprint 100 m wide × 100 m deep, ceiling 6.5 m.
//   Inner rooms: main 30x30, east wing 22x30, west wing 15x30, north corridor 12x12.
//   Cover: 50+ objects across the 4 rooms + connecting corridors.
//   Lights: 12 ceiling lamps (1-2 per room + corridor checkpoints) + 6 wall fixtures.
//   Fog: ~25 m visibility (denser than the 30 m round-5 default; from 0.052 → 0.040).
// ----------------------------------------------------------------------------
const WORLD = { width: 100, depth: 100, height: 6.5 };

function buildWorld(scene) {
  const world = new THREE.Group();
  world.name = 'BioLabWorld';

  // ---------- floor & ceiling ----------
  world.add(makeFloor());
  world.add(makeCeiling());

  const matWall = (tex) => new THREE.MeshStandardMaterial({
    map: tex, color: 0xb0b6a8, roughness: 0.9, metalness: 0.0,
  });
  const wallTex = makeWallTexture();

  // ---------- outer walls ----------
  const W = WORLD.width, D = WORLD.depth, H = WORLD.height;
  // north (carries a door into the north corridor)
  {
    const w = makeWall({ w: W, h: H, d: 0.4, withHole: 'door', holeSize: 3.0 });
    w.traverse(o => { if (o.isMesh) o.material = matWall(wallTex); });
    w.position.set(0, H / 2, -D / 2);
    world.add(w);
  }
  // south — solid (forces the player to loop around to the north door or east)
  {
    const w = makeWall({ w: W, h: H, d: 0.4 });
    w.material = matWall(wallTex);
    w.position.set(0, H / 2, D / 2);
    world.add(w);
  }
  // east
  {
    const w = makeWall({ w: D, h: H, d: 0.4 });
    w.material = matWall(wallTex);
    w.position.set(W / 2, H / 2, 0);
    w.rotation.y = Math.PI / 2;
    world.add(w);
  }
  // west — with a breach (blown out) section to keep the round-6 art feel
  {
    const w = makeWall({ w: D, h: H, d: 0.4 });
    w.material = matWall(wallTex);
    w.position.set(-W / 2, H / 2, 0);
    w.rotation.y = Math.PI / 2;
    world.add(w);
    // overlay a breach fragment cluster
    const breach = makeBreachWall({ w: 6, h: 4, d: 0.6 });
    breach.position.set(-W / 2 + 0.1, 0, -12);
    breach.rotation.y = Math.PI / 2;
    world.add(breach);
  }

  // ---------- room boundary walls (round-7 100x100) ----------
  //   main building outer walls   x = ±15, z = ±15   (30x30 inner)
  //   west wing east wall         x = -22  (15 wide on -37..-22)
  //   east wing west wall         x = +15  (sealed against main)
  //   east wing east wall         x = +37  (15x30 box: x +15..+37, z -15..+15)
  //   north corridor door         z = -15 with opening x = -6..+6
  //   doorways on every wall segment so rooms connect
  const midWallMat = matWall(wallTex);

  // --- main building west wall (x = -15), with one opening (z = -2..+2)
  {
    const a = new THREE.Mesh(new THREE.BoxGeometry(0.3, H, 13), midWallMat);
    a.position.set(-15, H / 2, -9);
    a.castShadow = a.receiveShadow = true;
    world.add(a);
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.3, H, 13), midWallMat);
    b.position.set(-15, H / 2,  9);
    b.castShadow = b.receiveShadow = true;
    world.add(b);
    // door gap z = -2..+2
  }
  // --- main building east wall (x = +15), full span (sealed against east wing)
  {
    const seg = new THREE.Mesh(new THREE.BoxGeometry(0.3, H, 30), midWallMat);
    seg.position.set(15, H / 2, 0);
    seg.castShadow = seg.receiveShadow = true;
    world.add(seg);
  }
  // --- main building north wall (z = -15), with one opening (x = -6..+6 → north corridor)
  {
    const a = new THREE.Mesh(new THREE.BoxGeometry(12, H, 0.3), midWallMat);
    a.position.set(-9, H / 2, -15);
    a.castShadow = a.receiveShadow = true;
    world.add(a);
    const b = new THREE.Mesh(new THREE.BoxGeometry(12, H, 0.3), midWallMat);
    b.position.set( 9, H / 2, -15);
    b.castShadow = b.receiveShadow = true;
    world.add(b);
    // door gap x = -6..+6
  }
  // --- main building south wall (z = +15), sealed
  {
    const seg = new THREE.Mesh(new THREE.BoxGeometry(30, H, 0.3), midWallMat);
    seg.position.set(0, H / 2, 15);
    seg.castShadow = seg.receiveShadow = true;
    world.add(seg);
  }

  // --- west wing east wall (x = -22)
  {
    const seg = new THREE.Mesh(new THREE.BoxGeometry(0.3, H, 30), midWallMat);
    seg.position.set(-22, H / 2, 0);
    seg.castShadow = seg.receiveShadow = true;
    world.add(seg);
  }
  // --- west wing north + south walls (closing the 15x30 box)
  {
    const a = new THREE.Mesh(new THREE.BoxGeometry(15, H, 0.3), midWallMat);
    a.position.set(-29.5, H / 2, -15);
    a.castShadow = a.receiveShadow = true;
    world.add(a);
    const b = new THREE.Mesh(new THREE.BoxGeometry(15, H, 0.3), midWallMat);
    b.position.set(-29.5, H / 2,  15);
    b.castShadow = b.receiveShadow = true;
    world.add(b);
  }
  // --- east wing east wall (x = +37) and north + south walls (22x30 box)
  {
    const a = new THREE.Mesh(new THREE.BoxGeometry(0.3, H, 30), midWallMat);
    a.position.set(37, H / 2, 0);
    a.castShadow = a.receiveShadow = true;
    world.add(a);
    const b = new THREE.Mesh(new THREE.BoxGeometry(22, H, 0.3), midWallMat);
    b.position.set(26, H / 2, -15);
    b.castShadow = b.receiveShadow = true;
    world.add(b);
    const c = new THREE.Mesh(new THREE.BoxGeometry(22, H, 0.3), midWallMat);
    c.position.set(26, H / 2,  15);
    c.castShadow = c.receiveShadow = true;
    world.add(c);
  }
  // --- door in east wing west wall (x = +15) — single 4m opening
  {
    const a = new THREE.Mesh(new THREE.BoxGeometry(0.3, H, 13), midWallMat);
    a.position.set(15, H / 2, -13.5);
    a.castShadow = a.receiveShadow = true;
    world.add(a);
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.3, H, 13), midWallMat);
    b.position.set(15, H / 2,  13.5);
    b.castShadow = b.receiveShadow = true;
    world.add(b);
    // door gap z = -2..+2
  }

  // ---------- inner divider walls in the main building ----------
  // Split the 30x30 main building into 4 quadrants (NW, NE, SW, SE) with a
  // cross-shaped hallway (gap at x = -3..+3 and z = -3..+3).
  // Vertical (x = 0) — split east / west with door at z = 0
  {
    const a = new THREE.Mesh(new THREE.BoxGeometry(0.3, H, 12), midWallMat);
    a.position.set(0, H / 2, -9);
    a.castShadow = a.receiveShadow = true;
    world.add(a);
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.3, H, 12), midWallMat);
    b.position.set(0, H / 2,  9);
    b.castShadow = b.receiveShadow = true;
    world.add(b);
  }
  // Horizontal (z = 0) — split north / south with door at x = 0
  {
    const a = new THREE.Mesh(new THREE.BoxGeometry(12, H, 0.3), midWallMat);
    a.position.set(-9, H / 2, 0);
    a.castShadow = a.receiveShadow = true;
    world.add(a);
    const b = new THREE.Mesh(new THREE.BoxGeometry(12, H, 0.3), midWallMat);
    b.position.set( 9, H / 2, 0);
    b.castShadow = b.receiveShadow = true;
    world.add(b);
  }

  // ============================================================
  //  COVER (round-7 expand-map 100x100): aim for 50+ cover objects
  // ============================================================

  // ---------- cover: MAIN BUILDING (4 quadrants) ----------
  // quadrant names (relative to world center):
  //   NW = (-8,  -8) ~ lobby,    NE = ( 8,  -8) ~ stairs
  //   SW = (-8,   8) ~ server,   SE = ( 8,   8) ~ office
  // Each quadrant: ~5 cover objects (crates, barrels, low walls, console, desk, chair)

  // NW lobby (entrance side, near west door)
  // 4 crates in a stack
  for (let i = 0; i < 4; i++) {
    const c = makeCrate({ size: 1.0 });
    c.position.set(-11, 0.5 + i * 1.0, -10);
    world.add(c);
  }
  // 3 barrels
  for (let i = 0; i < 3; i++) {
    const b = makeBarrel();
    b.position.set(-6 + i * 0.9, 0, -10);
    world.add(b);
  }
  // 2 low walls (one along z, one along x)
  world.add(placeAt(makeLowWall({ w: 5, h: 1.0, d: 0.3 }), -7, 0.5, -6, Math.PI / 2));
  world.add(placeAt(makeLowWall({ w: 4, h: 0.8, d: 0.3 }), -10, 0.4, -3, 0));

  // NE stairs / upper floor
  world.add(placeAt(makeLowWall({ w: 5, h: 1.0, d: 0.3 }),  9, 0.5, -10));
  world.add(placeAt(makeLowWall({ w: 5, h: 1.0, d: 0.3 }),  8, 0.5, -6, Math.PI / 2));
  // 3 crates
  for (let i = 0; i < 3; i++) {
    const c = makeCrate({ size: 0.9 });
    c.position.set(10.5, 0.45, -3 + i * 2.0);
    c.rotation.y = (RAND() - 0.5) * 0.4;
    world.add(c);
  }
  // 1 barrel + 1 chair
  const neBarrel = makeBarrel(); neBarrel.position.set(7, 0, -10); world.add(neBarrel);
  world.add(placeAt(makeLowWall({ w: 0.6, h: 0.6, d: 0.6 }), 11, 0.3, -3));

  // SW server room (long console with monitors + tall rack)
  world.add(placeAt(makeLowWall({ w: 9, h: 1.0, d: 0.8 }), -8, 0.5,  6));
  world.add(placeAt(makeLowWall({ w: 9, h: 0.4, d: 0.6 }), -8, 1.0,  6, 0, 0, [0, 0, 0]));
  // 4 monitors on the console
  for (let i = 0; i < 4; i++) {
    const mon = new THREE.Mesh(
      new THREE.BoxGeometry(0.7, 0.5, 0.05),
      new THREE.MeshStandardMaterial({
        color: 0x101820,
        emissive: new THREE.Color(0x113322),
        emissiveIntensity: 0.6,
        roughness: 0.3,
      })
    );
    mon.position.set(-11 + i * 1.5, 1.35, 6 - 0.3);
    mon.castShadow = true;
    world.add(mon);
  }
  // 2 server racks (tall narrow low walls)
  world.add(placeAt(makeLowWall({ w: 1.0, h: 2.0, d: 0.6 }), -12, 1.0,  12));
  world.add(placeAt(makeLowWall({ w: 1.0, h: 2.0, d: 0.6 }), -10, 1.0,  12));
  // 1 chair
  world.add(placeAt(makeLowWall({ w: 0.6, h: 0.6, d: 0.6 }), -8, 0.3,  9));

  // SE office (desk + chair + filing cabinet + bookcase)
  world.add(placeAt(makeLowWall({ w: 4, h: 0.8, d: 1.4 }),  9, 0.4,  6));
  world.add(placeAt(makeLowWall({ w: 0.6, h: 0.6, d: 0.6 }),  7, 0.3,  4));
  // filing cabinet (tall narrow)
  world.add(placeAt(makeLowWall({ w: 1.2, h: 1.4, d: 0.6 }), 12, 0.7,  8));
  // bookcase
  world.add(placeAt(makeLowWall({ w: 3.0, h: 1.6, d: 0.4 }),  9, 0.8, 12, 0));
  // a paper pile / small box
  for (let i = 0; i < 2; i++) {
    const c = makeCrate({ size: 0.4 });
    c.position.set(10 + i * 0.6, 0.2, 6);
    world.add(c);
  }

  // ---------- cover: NORTH CORRIDOR (12x12, z = -50..-38) ----------
  // x: -6..+6, z: -50..-38
  // 3 barrels + 3 crates
  for (let i = 0; i < 3; i++) {
    const b = makeBarrel();
    b.position.set(-3 + i * 1.0, 0, -46);
    world.add(b);
  }
  for (let i = 0; i < 3; i++) {
    const c = makeCrate({ size: 0.9 });
    c.position.set(2 + i * 1.4, 0.45, -44);
    c.rotation.y = (RAND() - 0.5) * 0.4;
    world.add(c);
  }
  // 1 low wall choke point
  world.add(placeAt(makeLowWall({ w: 0.3, h: 1.0, d: 4 }), 0, 0.5, -40));

  // ---------- cover: WEST WING (lab, 15x30) ----------
  // x: -37..-22, z: -15..+15
  // 5 barrels along the bench
  for (let i = 0; i < 5; i++) {
    const b = makeBarrel();
    b.position.set(-35, 0, -10 + i * 5);
    world.add(b);
  }
  // 3 low wall benches
  world.add(placeAt(makeLowWall({ w: 10, h: 1.0, d: 0.6 }), -29, 0.5, -10));
  world.add(placeAt(makeLowWall({ w: 10, h: 1.0, d: 0.6 }), -29, 0.5,   0));
  world.add(placeAt(makeLowWall({ w: 10, h: 1.0, d: 0.6 }), -29, 0.5,  10));
  // 4 lab stools
  for (let i = 0; i < 4; i++) {
    const s = makeCrate({ size: 0.5 });
    s.position.set(-25, 0.25, -8 + i * 5);
    world.add(s);
  }
  // 3 specimen tanks (vertical pipe cluster at west end)
  for (let i = 0; i < 3; i++) {
    world.add(placeAt(makePipe({ length: 2.5, axis: 'y' }), -25 + i * 1.2, 1.25, 13.5));
  }
  // 2 tall lockers (tall low walls)
  world.add(placeAt(makeLowWall({ w: 1.0, h: 2.0, d: 0.5 }), -23, 1.0, -13));
  world.add(placeAt(makeLowWall({ w: 1.0, h: 2.0, d: 0.5 }), -23, 1.0,  13));

  // ---------- cover: EAST WING (warehouse, 22x30) ----------
  // x: +15..+37, z: -15..+15
  // Crate rows — 4x4 grid = 16 crates
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      const c = makeCrate({ size: 0.9 + RAND() * 0.4 });
      c.position.set(19 + i * 4.0, 0.45 + (j > 1 ? 0.9 : 0), -10 + j * 4.0);
      c.rotation.y = (RAND() - 0.5) * 0.3;
      world.add(c);
    }
  }
  // 6 barrels along the east wall
  for (let i = 0; i < 6; i++) {
    const b = makeBarrel();
    b.position.set(35, 0, -12 + i * 4.8);
    world.add(b);
  }
  // 3 shelves (long low walls) — north/middle/south
  world.add(placeAt(makeLowWall({ w: 0.4, h: 1.8, d: 10 }),  20, 0.9, -8));
  world.add(placeAt(makeLowWall({ w: 0.4, h: 1.8, d: 10 }),  28, 0.9,  0));
  world.add(placeAt(makeLowWall({ w: 0.4, h: 1.8, d: 10 }),  20, 0.9,  8));

  // ---------- cover: connecting corridors ----------
  // corridor between main (x=15 east wall) and east wing (x=15..37)
  for (let i = 0; i < 4; i++) {
    const c = makeCrate({ size: 0.8 });
    c.position.set(17, 0.4, -10 + i * 6);
    c.rotation.y = (RAND() - 0.5) * 0.5;
    world.add(c);
  }
  // corridor between main and west wing (x=-15..-22)
  for (let i = 0; i < 3; i++) {
    const b = makeBarrel();
    b.position.set(-18.5, 0, -10 + i * 8);
    world.add(b);
  }
  // corridor between main and north corridor (z=-15..-38, x=-6..+6)
  for (let i = 0; i < 3; i++) {
    const c = makeCrate({ size: 0.7 });
    c.position.set(-2 + i * 2, 0.35, -25);
    c.rotation.y = (RAND() - 0.5) * 0.5;
    world.add(c);
  }
  // Total cover: ~12 (main) + 7 (north) + 17 (west) + 25 (east) + 10 (corridors)
  //            = ~71 cover objects (>=50)

  // ---------- pipes along the ceiling ----------
  // Main building (cross of 2 long pipes)
  world.add(placeAt(makePipe({ length: 28, axis: 'x' }), 0, 5.5, -4));
  world.add(placeAt(makePipe({ length: 28, axis: 'x' }), 0, 5.0,  4));
  // Cross pipe down the middle of the main building.
  world.add(placeAt(makePipe({ length: 28, axis: 'z' }), -4, 5.3, 0));
  // East wing pipes (2 along the long axis)
  world.add(placeAt(makePipe({ length: 28, axis: 'z' }), 22, 5.5, 0));
  world.add(placeAt(makePipe({ length: 28, axis: 'z' }), 32, 5.5, 0));
  // West wing pipe
  world.add(placeAt(makePipe({ length: 28, axis: 'z' }), -29, 5.5, 0));
  // North corridor pipe
  world.add(placeAt(makePipe({ length: 10, axis: 'x' }), 0, 5.5, -44));
  // Vertical drops
  for (let i = 0; i < 6; i++) {
    world.add(placeAt(makePipe({ length: 2, axis: 'y' }), -30 + i * 13, 4.5, 0));
  }

  // ---------- ceiling lamps ----------
  // round-7 expand-map 100x100: 12 ceiling lamps — 1-2 per room + corridor.
  const lampPositions = [
    // NW lobby
    { p: new THREE.Vector3(-9,  6.2, -9), c: 0xfff0c0 },
    // NE stairs
    { p: new THREE.Vector3( 9,  6.2, -9), c: 0x88ff88 },
    // SW server
    { p: new THREE.Vector3(-9,  6.2,  9), c: 0x66ff66 },
    // SE office
    { p: new THREE.Vector3( 9,  6.2,  9), c: 0xfff0c0 },
    // Central hall cross
    { p: new THREE.Vector3( 0,  6.2,  0), c: 0xfff0c0 },
    // North corridor (2 lamps)
    { p: new THREE.Vector3(-3,  6.2, -45), c: 0x88ff88 },
    { p: new THREE.Vector3( 3,  6.2, -42), c: 0xfff0c0 },
    // West wing (lab) — 2 lamps
    { p: new THREE.Vector3(-29, 6.2, -8), c: 0x66ff66 },
    { p: new THREE.Vector3(-29, 6.2,  8), c: 0x88ff88 },
    // East wing (warehouse) — 3 lamps
    { p: new THREE.Vector3(20,  6.2, -8), c: 0xfff0c0 },
    { p: new THREE.Vector3(28,  6.2,  0), c: 0x88ff88 },
    { p: new THREE.Vector3(35,  6.2,  8), c: 0x66ff66 },
  ];
  const lamps = [];
  lampPositions.forEach(({ p, c }) => {
    const lamp = makeCeilingLamp({ color: c });
    lamp.position.copy(p);
    world.add(lamp);
    lamps.push({ mesh: lamp, color: c });
  });

  // ---------- point lights for the lamps ----------
  // round-9: bumped intensity 0.85 → 1.4 + extended range 22 → 28 so each
  // lamp actually lights its surrounding area. With the old 0.85/22 they
  // faded fast across the bigger 100x100 rooms and the player ended up
  // walking in near-total darkness.
  const lights = [];
  lampPositions.forEach(({ p, c }, i) => {
    const pl = new THREE.PointLight(c, 1.4, 28, 1.6);
    pl.position.set(p.x, p.y - 0.4, p.z);
    pl.castShadow = i % 3 === 0;          // shadow only on every 3rd light (perf)
    pl.shadow.mapSize.set(512, 512);
    pl.shadow.bias = -0.0008;
    pl.shadow.radius = 4;
    lights.push(pl);
    world.add(pl);
  });

  // ---------- wall-mounted warning lights ----------
  // round-7: 6 rotating SpotLights, one on each outer wall side (2 per wall).
  const wallLightPositions = [
    new THREE.Vector3(-W / 2 + 0.4, 4,  28),
    new THREE.Vector3(-W / 2 + 0.4, 4, -28),
    new THREE.Vector3( W / 2 - 0.4, 4,  28),
    new THREE.Vector3( W / 2 - 0.4, 4, -28),
    new THREE.Vector3( 28,          4, -D / 2 + 0.4),
    new THREE.Vector3(-28,          4, -D / 2 + 0.4),
  ];
  const wallFixtures = [];   // round-6: tracked for per-frame rotation + flicker
  wallLightPositions.forEach((p, idx) => {
    // SpotLight aimed at room center
    const sp = new THREE.SpotLight(0xff3322, 0.8, 12, Math.PI / 4, 0.4, 1.2);
    sp.position.copy(p);
    sp.target.position.set(0, 0, 0);   // aim at world center
    sp.castShadow = false;
    lights.push(sp);
    world.add(sp);
    world.add(sp.target);
    // Cylindrical housing (rotates around Y)
    const housing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.10, 0.10, 0.18, 8),
      new THREE.MeshStandardMaterial({
        color: 0x441111, emissive: 0xff3322, emissiveIntensity: 1.6,
        roughness: 0.4, metalness: 0.6,
      })
    );
    housing.position.copy(p);
    housing.rotation.z = Math.PI / 2;   // make it horizontal like a beacon
    housing.rotation.y = idx * Math.PI / 2;  // initial rotation offset
    world.add(housing);
    // Lens at the front of the housing (small bright sphere)
    const lens = new THREE.Mesh(
      new THREE.SphereGeometry(0.06, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xffaa66 })
    );
    lens.position.copy(p);
    world.add(lens);
    wallFixtures.push({ sp, housing, lens, basePhase: idx * 1.7 });
  });

  // ---------- far-wall blood decals (round-7 expand-map 100x100) ----------
  // Add dark-red paint decals on the far walls as "血迹" — billboarded
  // planes that are cheap and read at distance through the fog. Round-7
  // bumped from 7 to 10 decals to match the larger 100x100 footprint.
  const decalMat = new THREE.MeshBasicMaterial({
    color: 0x550a0a,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });
  const decalStreaks = [
    // x, y, z, w, h, rotY (facing -Z means the wall is to the player's -Z)
    { x: -38, y: 2.2, z: -D / 2 + 0.05, w: 6, h: 3.0, rotY: 0 },             // north wall far west
    { x: -12, y: 1.6, z: -D / 2 + 0.05, w: 7, h: 3.5, rotY: 0 },             // north wall west-center
    { x:  10, y: 2.0, z: -D / 2 + 0.05, w: 5, h: 2.5, rotY: 0 },             // north wall east-center
    { x:  35, y: 1.8, z: -D / 2 + 0.05, w: 5, h: 2.5, rotY: 0 },             // north wall far east
    { x:  W / 2 - 0.05, y: 2.0, z: -30, w: 6, h: 3,   rotY:  Math.PI / 2 },  // east wall north
    { x:  W / 2 - 0.05, y: 2.4, z:   0, w: 4, h: 2,   rotY:  Math.PI / 2 },  // east wall center
    { x:  W / 2 - 0.05, y: 2.2, z:  30, w: 5, h: 2.5, rotY:  Math.PI / 2 },  // east wall south
    { x: -W / 2 + 0.05, y: 1.8, z:  35, w: 5, h: 2.5, rotY: -Math.PI / 2 },  // west wall south
    { x: -W / 2 + 0.05, y: 2.0, z: -35, w: 4, h: 2.0, rotY: -Math.PI / 2 },  // west wall north
    { x:   0,  y: 2.0, z:  D / 2 - 0.05, w: 7, h: 3.0, rotY: Math.PI },      // south wall center (biggest)
  ];
  decalStreaks.forEach((d) => {
    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(d.w, d.h),
      decalMat.clone(),
    );
    plane.position.set(d.x, d.y, d.z);
    plane.rotation.y = d.rotY;
    world.add(plane);
  });

  // ---------- supporting wall fixtures: low wall in main hall cross ----------
  // gives the cross-shaped hallway a few mid-corridor low walls for cover
  world.add(placeAt(makeLowWall({ w: 0.3, h: 1.0, d: 3 }), 0, 0.5, -22));
  world.add(placeAt(makeLowWall({ w: 0.3, h: 1.0, d: 3 }), 0, 0.5,  22));

  scene.add(world);
  return { world, lamps, lights, wallFixtures };
}

function placeAt(obj, x, y, z, ry = 0, rx = 0, rz = 0) {
  obj.position.set(x, y, z);
  obj.rotation.set(rx, ry, rz);
  return obj;
}

// ----------------------------------------------------------------------------
// Camera, renderer, controls
// ----------------------------------------------------------------------------
function createCamera() {
  const cam = new THREE.PerspectiveCamera(
    70,                                                  // FOV
    window.innerWidth / window.innerHeight,
    0.05,                                                // near
    500                                                  // far
  );
  cam.position.set(0, 1.7, 30);                           // round-7 100x100: start in south hall, near main entrance
  cam.lookAt(0, 1.7, 0);
  return cam;
}

function createRenderer() {
  const r = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  r.setSize(window.innerWidth, window.innerHeight);
  r.shadowMap.enabled = true;
  r.shadowMap.type = THREE.PCFSoftShadowMap;
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.toneMapping = THREE.ACESFilmicToneMapping;
  r.toneMappingExposure = 1.15;   // round-9: 0.75 → 1.15 (was too dark, scene unreadable)
  return r;
}

// ----------------------------------------------------------------------------
// WASD key state — exposed for the player module to consume later. We do NOT
// implement movement here; the player module (separate task) will own that.
// ----------------------------------------------------------------------------
const keys = Object.create(null);
function bindKeyState() {
  const down = (e) => { keys[e.code] = true; };
  const up   = (e) => { keys[e.code] = false; };
  window.addEventListener('keydown', down);
  window.addEventListener('keyup', up);
  return () => {
    window.removeEventListener('keydown', down);
    window.removeEventListener('keyup', up);
  };
}

// ----------------------------------------------------------------------------
// Animation loop
// ----------------------------------------------------------------------------
let clock;
let lampFlickerSeed = 0;
let paused = false;  // round-3 design P1-2: pause flag

function tick() {
  requestAnimationFrame(tick);
  const dt = clock ? clock.getDelta() : 0.016;
  // Round-3 design P1-2: when paused, skip world updates but keep rendering
  // and the flicker animation.
  if (!paused) {
    if (typeof window.FPSGame.update === 'function') {
      window.FPSGame.update(dt);
    }
    // Apply weapon recoil as a small camera-rotation kick (round-1 fix).
    if (typeof window.FPSGame.__recoilPerFrame === 'function') {
      window.FPSGame.__recoilPerFrame(dt);
    }
  }
  // Round-2: tick HUD stats (survival time for death overlay).
  if (window.FPSGame.hud && typeof window.FPSGame.hud.tickStats === 'function') {
    window.FPSGame.hud.tickStats(dt);
  }
  // Lamp flicker — round-9: the previous flicker cycle (broken lamps, frequent
  // outages) was so aggressive that 25% of lamps were permanently dark AND
  // every lamp had a 0.6% per-frame chance of going dark, which compounded
  // to "all lamps always dark" on average. That made the entire scene
  // unreadable. We now keep flicker subtle (just emissive pulse on the
  // bulb material; lights themselves stay at full intensity).
  lampFlickerSeed += dt;
  if (window.FPSGame.__lights) {
    for (let i = 0; i < window.FPSGame.__lights.length; i++) {
      const L = window.FPSGame.__lights[i];
      // Cache the design-time base intensity on first tick.
      if (L.userData.baseIntensity == null) {
        L.userData.baseIntensity = L.intensity;
      }
      // Subtle ±10% sinusoidal flicker (no outages, no broken lamps).
      const n = Math.sin(lampFlickerSeed * (3 + i * 0.5) + i * 11) * 0.10;
      L.intensity = L.userData.baseIntensity * (1 + n);
    }
  }
  // round-6 P0-1: SpotLight warning lamps — rotate housing + flicker
  if (window.FPSGame.__wallFixtures) {
    for (let i = 0; i < window.FPSGame.__wallFixtures.length; i++) {
      const f = window.FPSGame.__wallFixtures[i];
      // Rotate housing around world Y (it was tilted on Z to be horizontal,
      // so we add a local Y rotation that visually appears to spin the lens)
      f.housing.rotation.y += dt * 2.5;          // 2.5 rad/s scan
      // 3Hz flicker
      const flick = 0.5 + 0.5 * Math.sin(lampFlickerSeed * 18 + f.basePhase);
      f.sp.intensity = 0.3 + flick * 0.7;          // 0.3 .. 1.0
      f.housing.material.emissiveIntensity = 1.0 + flick * 1.5;  // 1.0 .. 2.5
    }
  }
  window.FPSGame.renderer.render(window.FPSGame.scene, window.FPSGame.camera);
}

// ----------------------------------------------------------------------------
// Public start() — boot the game. Called from index.html on DOMContentLoaded.
// ----------------------------------------------------------------------------
function start() {
  const root = document.getElementById('game-root') || document.body;
  // wipe any existing canvas (in case of hot reload)
  root.querySelectorAll('canvas').forEach((c) => c.remove());

  // ---- scene ----
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a0d0a);                  // near-black
  // round-7 expand-map 100x100: fog density 0.052 → 0.040, giving ~25m
  // visibility (FogExp2: ~37% transmittance at 1/d). Keeps the corridors
  // atmospheric but lets the player see across the new larger rooms.
  scene.fog = new THREE.FogExp2(0x0a120c, 0.040);

  // ---- camera ----
  const camera = createCamera();

  // ---- renderer ----
  const renderer = createRenderer();
  renderer.domElement.id = 'fps-canvas';
  root.appendChild(renderer.domElement);

  // ---- ambient + a hemisphere for global visibility ----
  // Round-9: previous values (hemi 0.35 + ambient 0.15 = 0.50 total) were
  // far too dim once the point-lamp flicker had knocked out half the
  // room lights. Bumping these ensures the player can always see the
  // walls/floor/cover even if every point light happens to be in outage
  // simultaneously. The aesthetic "dark bio-lab" feel is still there
  // because of the fog (0.04 = ~25m) and tone-mapped exposure.
  const hemi = new THREE.HemisphereLight(0x335544, 0x111511, 0.9);
  scene.add(hemi);
  const ambient = new THREE.AmbientLight(0x445544, 0.55);
  scene.add(ambient);

  // Round-2 art P1-3: a soft orange "outside" light coming through the west
  // breach, suggesting a setting sun / breach day-light. Subtle so it
  // doesn't fight the cold-green interior.
  const breachLight = new THREE.DirectionalLight(0xffb050, 0.18);
  breachLight.position.set(-25, 6, -4);   // outside the west breach
  breachLight.target.position.set(0, 1, 0);
  scene.add(breachLight);
  scene.add(breachLight.target);

  // ---- world ----
  const { world, lights, wallFixtures } = buildWorld(scene);
  window.FPSGame.__lights = lights;
  window.FPSGame.__wallFixtures = wallFixtures;

  // ---- controls ----
  // PointerLockControls: when the user clicks the canvas, the mouse gets
  // captured and the camera's rotation is driven by mouse delta. WASD is left
  // for the player module.
  const controls = new PointerLockControls(camera, renderer.domElement);
  scene.add(controls.getObject ? controls.getObject() : camera); // PointerLockControls' object is the camera itself in r160+

  // Apply weapon recoil as a small extra camera rotation. PointerLockControls
  // does not provide this natively; we add it on top of the existing yaw/pitch
  // by rotating around the camera's local right (x) and up (y) axes.
  // Stored recoil is decayed by weapons.js every frame via state.recoil*.
  const recoilState = { pitch: 0, yaw: 0 };
  controls.applyRecoil = function (pitch, yaw) {
    if (typeof pitch === 'number') recoilState.pitch += pitch;
    if (typeof yaw === 'number')   recoilState.yaw   += yaw;
  };
  // Each frame, push the accumulated recoil into the camera quaternion and
  // then decay it back to 0. We hook into the same renderer.render path that
  // the lamp flicker uses.
  const _recoilEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  function applyRecoilPerFrame(dt) {
    if (Math.abs(recoilState.pitch) < 1e-4 && Math.abs(recoilState.yaw) < 1e-4) {
      return;
    }
    // Read current camera euler, add recoil, write back.
    _recoilEuler.setFromQuaternion(camera.quaternion, 'YXZ');
    _recoilEuler.x += recoilState.pitch;     // pitch (look up/down)
    _recoilEuler.y += recoilState.yaw;       // yaw   (look left/right)
    camera.quaternion.setFromEuler(_recoilEuler);
    // Decay (~80% gone in 0.5s).
    const decay = Math.max(0, 1 - dt * 6);
    recoilState.pitch *= decay;
    recoilState.yaw   *= decay;
  }
  window.FPSGame.__recoilPerFrame = applyRecoilPerFrame;
  window.FPSGame.__recoilState = recoilState;

  // Click-to-lock UX: the HUD layer (hud.js) owns the start overlay. We only
  // show a small click-to-resume prompt when the user has ESC'd out mid-game.
  // (Round-1 fix: removed the duplicate full-screen overlay — hud.js already
  // provides a "开始游戏" button which calls controls.lock()).
  // Round-3 design P1-2: ESC now PAUSES the game (sets paused=true) and
  // shows a "PAUSED" overlay. Click-to-resume unlocks + clears pause.
  let pausePrompt = null;
  function showPausePrompt(show) {
    if (show && !pausePrompt) {
      paused = true;  // halt world updates
      pausePrompt = document.createElement('div');
      pausePrompt.id = 'fps-pause-prompt';
      pausePrompt.innerHTML = `
        <div style="font-size:42px; font-weight:bold; letter-spacing:6px; color:#9fdcff; text-shadow:0 0 12px rgba(120,200,255,0.6);">⏸ PAUSED</div>
        <div style="font-size:14px; color:#88a688; margin-top:6px; letter-spacing:2px;">点击继续 · Click to resume</div>
      `;
      Object.assign(pausePrompt.style, {
        position: 'fixed', left: '50%', top: '50%', transform: 'translate(-50%, -50%)',
        padding: '28px 42px', background: 'rgba(0,0,0,0.85)', color: '#cfe7c6',
        border: '1px solid rgba(120,180,120,0.5)', borderRadius: '6px',
        fontFamily: 'Consolas, monospace', textAlign: 'center',
        cursor: 'pointer', zIndex: '9000', userSelect: 'none',
      });
      pausePrompt.addEventListener('click', () => controls.lock());
      root.appendChild(pausePrompt);
    } else if (!show && pausePrompt) {
      paused = false;
      pausePrompt.remove();
      pausePrompt = null;
    }
  }
  controls.addEventListener('lock', () => showPausePrompt(false));
  controls.addEventListener('unlock', () => {
    // Only show the resume prompt if the player has actually started (the
    // HUD start overlay handles the very first unlock). We approximate
    // "started" by checking whether the HUD overlay is hidden.
    const hudOverlay = document.getElementById('fps-overlay');
    const hudStarted = hudOverlay && hudOverlay.style.display === 'none';
    if (hudStarted) showPausePrompt(true);
  });

  // ---- key state for downstream modules ----
  const unbindKeys = bindKeyState();

  // ---- window resize ----
  function onResize() {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  }
  window.addEventListener('resize', onResize);

  // ---- update(dt) skeleton (filled in by integration task) ----
  window.FPSGame.update = function update(dt) {
    // TODO(player-and-zombie): apply gravity, move player, run zombie AI.
    // TODO(weapons-and-hud): tick weapon timers, refresh HUD.
    // For now this is intentionally a no-op so the renderer still runs.
  };

  // ---- export public API ----
  Object.assign(window.FPSGame, {
    scene, camera, renderer, world, controls,
    keys,                          // read-only key state for player module
    constants: { WORLD },          // map dimensions for collision/AI
    helpers: { placeAt },
    dispose() {
      unbindKeys();
      window.removeEventListener('resize', onResize);
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  });

  // ---- start the loop ----
  clock = new THREE.Clock();
  tick();
}

// Export the start function so the HTML can call it on DOMContentLoaded
export { start };

// ----------------------------------------------------------------------------
// Auto-boot — Make the module self-sufficient: as soon as it's loaded and the
// DOM is ready, the game starts. This is important because parallel tasks
// sometimes rewrite index.html in ways that lose the explicit `start()` call
// or the importmap. By auto-booting inside the module, the contract becomes
// "include <script type="module" src="src/scene.js"> and the world appears",
// which is robust against HTML rewrites.
//
// We still export `start` so callers (the integration task, the smoke
// harness) can call it directly. The guard prevents a double-init if both
// auto-boot and a manual call happen.
// ----------------------------------------------------------------------------
if (typeof window !== 'undefined' && !window.FPSGame.__sceneBooted) {
  const boot = () => {
    if (window.FPSGame.__sceneBooted) return;
    window.FPSGame.__sceneBooted = true;
    try {
      start();
    } catch (err) {
      // Surface a visible error so the user can see what went wrong.
      // This is the same fail-loud pattern index.html uses.
      const root = document.getElementById('game-root') || document.body;
      const box = document.createElement('pre');
      box.style.cssText = 'position:fixed;left:12px;top:12px;right:12px;padding:12px;background:rgba(60,0,0,0.85);color:#ffd;font:12px monospace;z-index:9999;white-space:pre-wrap;';
      box.textContent = 'FPS start() failed:\n' + (err && err.stack || err);
      root.appendChild(box);
      // Also log so dev tools see it
      // eslint-disable-next-line no-console
      console.error('FPS start() failed:', err);
      throw err;
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    // DOM is already parsed (the script tag is at the bottom of body,
    // or this module is being evaluated after the document is ready).
    boot();
  }
}
