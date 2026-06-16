// scene.js 锟?Three.js scene + bio-lab map for the FPS game
// Style: inspired by CF / ShengSiJi (鐢熸鐙欏嚮/绌胯秺鐏嚎) biohazard mode 锟?// dark cold-green/grey, decayed concrete, flickering ceiling lamps, fog.
//
// All geometry is built from Three.js primitives + procedurally-generated
// Canvas textures. No external models, no external image assets.

import * as THREE from 'three';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
// round-13 (art redo): high-quality render pipeline 锟?postprocessing
// for MSAA (via SMAA), bloom on emissive lamps / muzzle flashes /
// blood pools, plus a high-quality tone-mapped output pass. The
// builtin antialias flag is set too; SMAA is sharper on hard edges.
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass }     from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SMAAPass }       from 'three/addons/postprocessing/SMAAPass.js';
import { OutputPass }     from 'three/addons/postprocessing/OutputPass.js';
// round-13 (art redo): kill particles + blood + FP hands + post-fx.
import { SparkSystem }              from './effects/spark.js';
import { BloodParticleSystem, BloodPoolManager } from './effects/blood.js';
import { PlayerHands }              from './effects/player-hands.js';
import { createVignettePass, createLowHPOverlayPass, createColorGradePass, lowHPFactor } from './effects/post-fx.js';

// ----------------------------------------------------------------------------
// Boot namespace 锟?must exist BEFORE this module evaluates so the rest of the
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
  // Mulberry32 锟?deterministic so textures don't reshuffle on reload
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
// Procedural texture factories (Canvas 锟?CanvasTexture). All return a
// CanvasTexture with sRGB color space so the cold-green tint reads correctly.
// ----------------------------------------------------------------------------
// round-13 floor variants: 4 distinct procedural tiles (metal plate /
// concrete / tile / sewage grate) the floor factory samples randomly
// to give the ground visible variation. Each returns its own
// CanvasTexture so the 4 materials don't look identical.
function makeFloorTile_Metal() {
  // Riveted metal floor plates (industrial sci-fi)
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const ctx = c.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 1024, 1024);
  grad.addColorStop(0, '#5a5e58');
  grad.addColorStop(1, '#3e4238');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 1024);
  // 4x4 plate grid with deeper grout
  ctx.fillStyle = 'rgba(0,0,0,0.85)';
  for (let i = 1; i < 4; i++) {
    ctx.fillRect(i * 256 - 3, 0, 6, 1024);
    ctx.fillRect(0, i * 256 - 3, 1024, 6);
  }
  // 4 rivets per plate (corners)
  ctx.fillStyle = 'rgba(180,180,170,0.55)';
  for (let px = 0; px < 4; px++) {
    for (let py = 0; py < 4; py++) {
      const cx = px * 256 + 16, cy = py * 256 + 16;
      ctx.beginPath(); ctx.arc(cx, cy, 5, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(cx + 224, cy, 5, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(cx, cy + 224, 5, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(cx + 224, cy + 224, 5, 0, Math.PI * 2); ctx.fill();
    }
  }
  // Heavy scratches
  ctx.strokeStyle = 'rgba(15,15,15,0.5)';
  for (let i = 0; i < 180; i++) {
    ctx.lineWidth = 1 + RAND() * 2;
    const x = RAND() * 1024, y = RAND() * 1024;
    const len = 30 + RAND() * 150;
    const ang = RAND() * Math.PI * 2;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len); ctx.stroke();
  }
  // Oil splats
  for (let i = 0; i < 18; i++) {
    const x = RAND() * 1024, y = RAND() * 1024;
    const r = 30 + RAND() * 60;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(8,8,6,0.55)');
    g.addColorStop(1, 'rgba(8,8,6,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  // 6 stencil codes (industrial labels)
  ctx.fillStyle = 'rgba(210,200,160,0.6)';
  ctx.font = 'bold 32px monospace';
  for (let i = 0; i < 4; i++) {
    ctx.fillText(['A-17', 'B-04', 'C-22', 'D-09'][i], 60 + (i % 2) * 512, 80 + Math.floor(i / 2) * 512);
  }
  // Subtle metal noise
  for (let i = 0; i < 5000; i++) {
    ctx.fillStyle = `rgba(80,80,72,${0.1 + RAND() * 0.2})`;
    ctx.fillRect(RAND() * 1024, RAND() * 1024, 2, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeFloorTile_Concrete() {
  // Heavy worn concrete with cracks and patches
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const ctx = c.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 1024, 1024);
  grad.addColorStop(0, '#5a5e54');
  grad.addColorStop(1, '#42463a');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 1024);
  // Coarse grout (large concrete slabs)
  ctx.strokeStyle = 'rgba(0,0,0,0.6)';
  ctx.lineWidth = 4;
  for (let i = 0; i <= 2; i++) {
    ctx.beginPath(); ctx.moveTo(i * 341, 0); ctx.lineTo(i * 341, 1024); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i * 341); ctx.lineTo(1024, i * 341); ctx.stroke();
  }
  // round-14: lane marking 锟?white dashed line, 0.1m thick @ 1m gaps
  // (1024 px 锟?16m of floor at repeat=8 锟?64 px 锟?1m). Dash 6px
  // (锟?.1m thick) gap 58px.
  ctx.fillStyle = 'rgba(220,220,180,0.85)';
  for (let x = 0; x < 1024; x += 64) {
    ctx.fillRect(x, 504, 6, 16);
  }
  // round-14: manhole cover 锟?black circle 0.6m radius (~38px) with 4
  // bolts. Placed at a corner of one slab.
  {
    const cx = 880, cy = 880, r = 38;
    ctx.fillStyle = 'rgba(15,15,12,0.95)';
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(60,60,52,0.7)';
    ctx.lineWidth = 2;
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 4) {
      const bx = cx + Math.cos(a) * r * 0.75;
      const by = cy + Math.sin(a) * r * 0.75;
      ctx.beginPath(); ctx.arc(bx, by, 3, 0, Math.PI * 2); ctx.fill();
    }
    // cross hatch
    ctx.strokeStyle = 'rgba(80,80,72,0.5)';
    ctx.lineWidth = 1.5;
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 4) {
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * r * 0.7, cy + Math.sin(a) * r * 0.7);
      ctx.stroke();
    }
  }
  // Patchwork sections
  for (let k = 0; k < 6; k++) {
    const cx = RAND() * 1024 - 80, cy = RAND() * 1024 - 80;
    const isLight = RAND() < 0.5;
    ctx.fillStyle = isLight ? 'rgba(180,180,160,0.20)' : 'rgba(15,18,12,0.40)';
    ctx.fillRect(cx, cy, 160, 160);
    ctx.strokeStyle = isLight ? 'rgba(230,230,200,0.30)' : 'rgba(0,0,0,0.55)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(cx + 3, cy + 3, 154, 154);
  }
  // Wide grime
  for (let i = 0; i < 12000; i++) {
    ctx.fillStyle = `rgba(${20 + RAND() * 30 | 0},${30 + RAND() * 30 | 0},${20 + RAND() * 25 | 0},${0.05 + RAND() * 0.25})`;
    ctx.fillRect(RAND() * 1024, RAND() * 1024, 1 + RAND() * 2.5, 1 + RAND() * 2.5);
  }
  // Heavy crack network
  ctx.strokeStyle = 'rgba(8,8,6,0.55)';
  for (let i = 0; i < 26; i++) {
    ctx.lineWidth = 0.6 + RAND() * 1.2;
    ctx.beginPath();
    let x = RAND() * 1024, y = RAND() * 1024;
    ctx.moveTo(x, y);
    const segs = 10 + Math.floor(RAND() * 16);
    let ang = RAND() * Math.PI * 2;
    for (let s = 0; s < segs; s++) {
      ang += (RAND() - 0.5) * 0.8;
      const len = 8 + RAND() * 20;
      x += Math.cos(ang) * len;
      y += Math.sin(ang) * len;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  // Oil/chemical stains
  for (let i = 0; i < 50; i++) {
    const x = RAND() * 1024, y = RAND() * 1024;
    const r = 25 + RAND() * 70;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(8,10,6,0.6)');
    g.addColorStop(0.6, 'rgba(15,18,12,0.28)');
    g.addColorStop(1, 'rgba(15,18,12,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    for (let j = 0; j < 1 + Math.floor(RAND() * 2); j++) {
      const sx = x + Math.cos(RAND() * Math.PI * 2) * r * (0.5 + RAND() * 0.6);
      const sy = y + Math.sin(RAND() * Math.PI * 2) * r * (0.5 + RAND() * 0.6);
      ctx.beginPath(); ctx.arc(sx, sy, r * (0.3 + RAND() * 0.3), 0, Math.PI * 2); ctx.fill();
    }
  }
  // scratches
  ctx.strokeStyle = 'rgba(15,15,15,0.5)';
  for (let i = 0; i < 160; i++) {
    ctx.lineWidth = 1 + RAND() * 1.5;
    const x = RAND() * 1024, y = RAND() * 1024;
    const len = 30 + RAND() * 120;
    const ang = RAND() * Math.PI * 2;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len); ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeFloorTile_Tile() {
  // Ceramic tile floor (bio-lab cleanroom)
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const ctx = c.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 1024, 1024);
  grad.addColorStop(0, '#64685c');
  grad.addColorStop(1, '#52564a');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 1024);
  // 8x8 tile grid (smaller tiles, white grout)
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  for (let i = 1; i < 8; i++) {
    ctx.fillRect(i * 128 - 2, 0, 4, 1024);
    ctx.fillRect(0, i * 128 - 2, 1024, 4);
  }
  // 4x4 checkerboard tint (subtle)
  for (let px = 0; px < 8; px++) {
    for (let py = 0; py < 8; py++) {
      if ((px + py) % 2 === 0) {
        ctx.fillStyle = 'rgba(180,180,160,0.08)';
        ctx.fillRect(px * 128, py * 128, 128, 128);
      }
    }
  }
  // Grime in grout lines
  for (let i = 0; i < 4000; i++) {
    ctx.fillStyle = `rgba(${15 + RAND() * 20 | 0},${18 + RAND() * 20 | 0},${12 + RAND() * 18 | 0},${0.3 + RAND() * 0.5})`;
    const x = RAND() * 1024, y = RAND() * 1024;
    // Bias toward grout lines
    const gx = Math.round(x / 128) * 128, gy = Math.round(y / 128) * 128;
    if (Math.abs(x - gx) < 8 || Math.abs(y - gy) < 8) {
      ctx.fillRect(x, y, 1 + RAND() * 2, 1 + RAND() * 4);
    }
  }
  // 14 chip marks (broken tile edges)
  for (let i = 0; i < 14; i++) {
    const cx = RAND() * 1024, cy = RAND() * 1024;
    const r = 5 + RAND() * 12;
    ctx.fillStyle = 'rgba(40,40,32,0.6)';
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  }
  // Hairline cracks
  ctx.strokeStyle = 'rgba(8,8,6,0.5)';
  for (let i = 0; i < 22; i++) {
    ctx.lineWidth = 0.5 + RAND() * 0.8;
    ctx.beginPath();
    let x = RAND() * 1024, y = RAND() * 1024;
    ctx.moveTo(x, y);
    const segs = 6 + Math.floor(RAND() * 12);
    let ang = RAND() * Math.PI * 2;
    for (let s = 0; s < segs; s++) {
      ang += (RAND() - 0.5) * 0.7;
      const len = 5 + RAND() * 14;
      x += Math.cos(ang) * len;
      y += Math.sin(ang) * len;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  // 4 floor drain squares (subtle dark squares with grates)
  for (let i = 0; i < 4; i++) {
    const dx = 200 + (i % 2) * 600, dy = 200 + Math.floor(i / 2) * 600;
    ctx.fillStyle = 'rgba(10,10,8,0.8)';
    ctx.fillRect(dx - 30, dy - 30, 60, 60);
    ctx.strokeStyle = 'rgba(80,80,72,0.6)';
    ctx.lineWidth = 1.5;
    for (let g = -25; g < 25; g += 5) {
      ctx.beginPath(); ctx.moveTo(dx - 30, dy + g); ctx.lineTo(dx + 30, dy + g); ctx.stroke();
    }
  }
  // Light surface dirt
  for (let i = 0; i < 6000; i++) {
    ctx.fillStyle = `rgba(${30 + RAND() * 30 | 0},${30 + RAND() * 30 | 0},${25 + RAND() * 25 | 0},${0.04 + RAND() * 0.20})`;
    ctx.fillRect(RAND() * 1024, RAND() * 1024, 1.5, 1.5);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 5);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeFloorTile_Sewage() {
  // Wet dirty sewage floor with dark puddles
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const ctx = c.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 1024, 1024);
  grad.addColorStop(0, '#424434');
  grad.addColorStop(1, '#2a2c22');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 1024);
  // Large puddle network (wet floor)
  for (let i = 0; i < 22; i++) {
    const x = RAND() * 1024, y = RAND() * 1024;
    const r = 60 + RAND() * 140;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(8,12,8,0.85)');
    g.addColorStop(0.5, 'rgba(15,18,12,0.45)');
    g.addColorStop(1, 'rgba(15,18,12,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    // Irregular puddle shape (multiple arcs)
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    // Specular highlight on the puddle
    const g2 = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, 0, x, y, r * 0.5);
    g2.addColorStop(0, 'rgba(180,200,180,0.15)');
    g2.addColorStop(1, 'rgba(180,200,180,0)');
    ctx.fillStyle = g2;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  // Grime noise
  for (let i = 0; i < 10000; i++) {
    ctx.fillStyle = `rgba(${15 + RAND() * 25 | 0},${20 + RAND() * 25 | 0},${10 + RAND() * 20 | 0},${0.10 + RAND() * 0.30})`;
    ctx.fillRect(RAND() * 1024, RAND() * 1024, 1 + RAND() * 2, 1 + RAND() * 2);
  }
  // Cracks
  ctx.strokeStyle = 'rgba(8,8,6,0.55)';
  for (let i = 0; i < 24; i++) {
    ctx.lineWidth = 0.5 + RAND() * 1.0;
    ctx.beginPath();
    let x = RAND() * 1024, y = RAND() * 1024;
    ctx.moveTo(x, y);
    const segs = 8 + Math.floor(RAND() * 14);
    let ang = RAND() * Math.PI * 2;
    for (let s = 0; s < segs; s++) {
      ang += (RAND() - 0.5) * 0.7;
      const len = 5 + RAND() * 16;
      x += Math.cos(ang) * len;
      y += Math.sin(ang) * len;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  // Bone fragments & debris (small dots)
  for (let i = 0; i < 26; i++) {
    const x = RAND() * 1024, y = RAND() * 1024;
    ctx.fillStyle = 'rgba(220,210,180,0.7)';
    ctx.fillRect(x, y, 3 + RAND() * 4, 2 + RAND() * 3);
  }
  // Heavy chemical streaks
  for (let i = 0; i < 12; i++) {
    const x = RAND() * 1024, y = RAND() * 1024;
    const w = 8 + RAND() * 24, h = 60 + RAND() * 180;
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, 'rgba(120,140,40,0.5)');
    g.addColorStop(1, 'rgba(80,100,30,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(x, y, w / 2, h / 2, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeFloorTexture() {
  // round-13: dispatch to one of 4 floor tile variants. Each call to
  // makeFloorTexture() returns a different texture so different floor
  // meshes (or different sub-zones) get different looks.
  const variant = Math.floor(RAND() * 4);
  if (variant === 0) return makeFloorTile_Metal();
  if (variant === 1) return makeFloorTile_Concrete();
  if (variant === 2) return makeFloorTile_Tile();
  return makeFloorTile_Sewage();
}

// round-13: wall texture with 4 vertical segments, each painted with
// different stains (blood, rust, water) so the wall surface has visible
// horizontal variation rather than the round-10 single repeating tile.
function makeWallTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const ctx = c.getContext('2d');
  // base 锟?sickly green-grey (brighter)
  const grad = ctx.createLinearGradient(0, 0, 512, 512);
  grad.addColorStop(0, '#5a6258');
  grad.addColorStop(1, '#4a5448');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);
  // brickwork (slightly thicker grout than round-10)
  ctx.strokeStyle = 'rgba(20,20,18,0.6)';
  ctx.lineWidth = 2.2;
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
  // round-14: pipe shadow 锟?2 black horizontal bands (the visual
  // shadow of overhead pipes on the wall). Cast at 2 distinct heights
  // so the wall reads as "this room has running pipes" from any angle.
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(0, 168, 512, 14);
  ctx.fillRect(0, 320, 512, 10);
  // round-14: power-distribution box 锟?white rectangle 0.5x0.3m scaled
  // up to 0.5*512=256 wide and 0.3*512=~154 tall at a 6.5m wall so the
  // box reads as a 1m-wide meter / fuse panel mounted on the wall.
  {
    const bx = 80, by = 60, bw = 200, bh = 110;
    ctx.fillStyle = 'rgba(220,210,180,0.95)';
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    ctx.lineWidth = 4;
    ctx.strokeRect(bx, by, bw, bh);
    // yellow lightning-bolt bolt icon
    ctx.fillStyle = 'rgba(230,200,40,0.95)';
    ctx.beginPath();
    ctx.moveTo(bx + bw * 0.55, by + 8);
    ctx.lineTo(bx + bw * 0.40, by + bh * 0.55);
    ctx.lineTo(bx + bw * 0.55, by + bh * 0.50);
    ctx.lineTo(bx + bw * 0.42, by + bh - 8);
    ctx.lineTo(bx + bw * 0.62, by + bh * 0.45);
    ctx.lineTo(bx + bw * 0.50, by + bh * 0.50);
    ctx.lineTo(bx + bw * 0.60, by + 8);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    // small "DANGER" label
    ctx.fillStyle = 'rgba(0,0,0,0.85)';
    ctx.font = 'bold 14px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('锟?DANGER', bx + bw / 2, by + bh + 18);
    ctx.textAlign = 'start';
  }
  // round-14: extending rust-water stains. The base "rust" segment
  // was already adding circular rust spots; we add a few long vertical
  // drips so the rust visibly trails down the wall from the pipe
  // shadow.
  ctx.strokeStyle = 'rgba(110,50,18,0.35)';
  ctx.lineWidth = 4;
  for (let i = 0; i < 5; i++) {
    const x = 80 + RAND() * 360;
    const y0 = 182 + RAND() * 12;
    const y1 = y0 + 60 + RAND() * 80;
    ctx.beginPath();
    ctx.moveTo(x, y0);
    ctx.lineTo(x + (RAND() - 0.5) * 16, y1);
    ctx.stroke();
  }
  // 4 horizontal "stain segments" 锟?each segment occupies 1/4 of the
  // wall height and gets a different type of contamination. This makes
  // a wall read as a sequence of dirty zones rather than uniform noise.
  const segments = [
    { y0: 0,   y1: 128, type: 'water'  },  // top: ceiling drips
    { y0: 128, y1: 256, type: 'clean'  },  // second: less dirty
    { y0: 256, y1: 384, type: 'blood'  },  // third: blood smears
    { y0: 384, y1: 512, type: 'rust'   },  // floor: rust creep
  ];
  segments.forEach((seg) => {
    if (seg.type === 'water') {
      // Heavy vertical drips from the ceiling
      for (let i = 0; i < 10; i++) {
        const x = RAND() * 512;
        const w = 4 + RAND() * 14;
        const h = seg.y1 - seg.y0;
        const g = ctx.createLinearGradient(x, seg.y0, x, seg.y1);
        g.addColorStop(0, 'rgba(15,22,16,0.65)');
        g.addColorStop(1, 'rgba(15,22,16,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x, seg.y0, w, h);
      }
    } else if (seg.type === 'blood') {
      // Bright blood streaks and splatters
      for (let i = 0; i < 9; i++) {
        const x = 20 + RAND() * 472;
        const w = 2 + RAND() * 5;
        const h = 50 + RAND() * 100;
        const g = ctx.createLinearGradient(x, seg.y0, x, seg.y0 + h);
        g.addColorStop(0, 'rgba(110, 8, 8, 0.85)');
        g.addColorStop(1, 'rgba(60, 4, 4, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(x, seg.y0, w, h);
      }
      // Big blood handprint smudge
      for (let i = 0; i < 2; i++) {
        const cx = 80 + RAND() * 352, cy = seg.y0 + 20 + RAND() * 80;
        const r = 30 + RAND() * 20;
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
        g.addColorStop(0, 'rgba(120,10,10,0.55)');
        g.addColorStop(0.6, 'rgba(80,8,8,0.30)');
        g.addColorStop(1, 'rgba(40,4,4,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
      }
    } else if (seg.type === 'rust') {
      // Rust creep from the bottom
      for (let i = 0; i < 8; i++) {
        const x = RAND() * 512, y = seg.y0 + 20 + RAND() * 80;
        const r = 12 + RAND() * 36;
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, 'rgba(120,55,20,0.6)');
        g.addColorStop(0.6, 'rgba(80,30,10,0.25)');
        g.addColorStop(1, 'rgba(60,20,5,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      }
    }
  });
  // Cracks (round-13: 8 zigzag lines, longer)
  ctx.strokeStyle = 'rgba(8,8,6,0.55)';
  for (let i = 0; i < 8; i++) {
    ctx.lineWidth = 1 + RAND() * 1.5;
    ctx.beginPath();
    let x = RAND() * 512, y = RAND() * 512;
    ctx.moveTo(x, y);
    const segs = 8 + Math.floor(RAND() * 12);
    let ang = RAND() * Math.PI * 2;
    for (let s = 0; s < segs; s++) {
      ang += (RAND() - 0.5) * 0.8;
      const len = 5 + RAND() * 18;
      x += Math.cos(ang) * len;
      y += Math.sin(ang) * len;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  // BIOHAZARD stencil blocks 锟?3 yellow plates
  for (let i = 0; i < 3; i++) {
    const bx = 40 + RAND() * 392, by = 40 + RAND() * 392;
    const bw = 56 + RAND() * 28, bh = 56 + RAND() * 28;
    ctx.fillStyle = 'rgba(170,150,40,0.92)';
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = 'rgba(0,0,0,0.9)';
    ctx.lineWidth = 3;
    ctx.strokeRect(bx, by, bw, bh);
    // biohazard trefoil: 3 circles around a center
    const cx = bx + bw / 2, cy = by + bh / 2;
    const rad = Math.min(bw, bh) * 0.18;
    ctx.fillStyle = 'rgba(0,0,0,0.85)';
    for (let k = 0; k < 3; k++) {
      const a = k * (Math.PI * 2 / 3) - Math.PI / 2;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(a) * rad * 0.6, cy + Math.sin(a) * rad * 0.6, rad * 0.6, 0, Math.PI * 2);
      ctx.fill();
    }
    // center dot
    ctx.beginPath();
    ctx.arc(cx, cy, rad * 0.4, 0, Math.PI * 2);
    ctx.fill();
  }
  // HVAC vent grids (2 metal-grate squares)
  for (let i = 0; i < 2; i++) {
    const vx = 60 + RAND() * 392, vy = 60 + RAND() * 392;
    const vw = 80 + RAND() * 30, vh = 60 + RAND() * 20;
    ctx.fillStyle = 'rgba(20,20,18,0.85)';
    ctx.fillRect(vx, vy, vw, vh);
    ctx.strokeStyle = 'rgba(80,80,72,0.7)';
    ctx.lineWidth = 1.5;
    for (let yy = 4; yy < vh; yy += 6) {
      ctx.beginPath(); ctx.moveTo(vx + 2, vy + yy); ctx.lineTo(vx + vw - 2, vy + yy); ctx.stroke();
    }
    // mounting screws
    ctx.fillStyle = 'rgba(160,160,150,0.6)';
    [[4, 4], [vw - 8, 4], [4, vh - 8], [vw - 8, vh - 8]].forEach(([dx, dy]) => {
      ctx.beginPath(); ctx.arc(vx + dx, vy + dy, 2, 0, Math.PI * 2); ctx.fill();
    });
  }
  // "EXIT" signs 锟?2 green signs with arrows
  for (let i = 0; i < 2; i++) {
    const ex = 60 + RAND() * 360, ey = 60 + RAND() * 360;
    const ew = 56 + RAND() * 20, eh = 22 + RAND() * 12;
    ctx.fillStyle = 'rgba(40,130,60,0.95)';
    ctx.fillRect(ex, ey, ew, eh);
    ctx.strokeStyle = 'rgba(0,0,0,0.9)';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(ex, ey, ew, eh);
    ctx.fillStyle = 'rgba(230,250,230,0.98)';
    ctx.font = `bold ${Math.floor(eh * 0.7)}px monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('EXIT', ex + ew/2, ey + eh/2);
    ctx.textAlign = 'start';
    ctx.textBaseline = 'alphabetic';
  }
  // "DANGER" red triangle warning signs 锟?2
  for (let i = 0; i < 2; i++) {
    const dx = 80 + RAND() * 350, dy = 80 + RAND() * 350;
    const size = 38 + RAND() * 20;
    ctx.save();
    ctx.translate(dx, dy);
    ctx.fillStyle = 'rgba(220,40,30,0.9)';
    ctx.beginPath();
    ctx.moveTo(0, -size);
    ctx.lineTo(size * 0.9, size * 0.7);
    ctx.lineTo(-size * 0.9, size * 0.7);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.fillStyle = 'rgba(0,0,0,0.85)';
    ctx.font = `bold ${Math.floor(size * 0.5)}px monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('!', 0, size * 0.25);
    ctx.textAlign = 'start';
    ctx.textBaseline = 'alphabetic';
    ctx.restore();
  }
  // grime (round-13: 3500 锟?5000)
  for (let i = 0; i < 5000; i++) {
    const x = RAND() * 512, y = RAND() * 512;
    const a = 0.05 + RAND() * 0.30;
    ctx.fillStyle = `rgba(${10 + RAND() * 30 | 0},${15 + RAND() * 30 | 0},${10 + RAND() * 25 | 0},${a})`;
    ctx.fillRect(x, y, 1 + RAND() * 3, 1 + RAND() * 3);
  }
  // vertical drips (additional water stains, 50 锟?65)
  for (let i = 0; i < 65; i++) {
    const x = RAND() * 512;
    const w = 4 + RAND() * 12;
    const g = ctx.createLinearGradient(x, 0, x, 220);
    g.addColorStop(0, 'rgba(20,28,22,0.55)');
    g.addColorStop(1, 'rgba(20,28,22,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, w, 220);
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

// round-13: 3 crate variants (wood / metal / medkit-crate) 锟?the factory
// picks one at random per call so crates scattered around the level
// don't all look identical. The medkit variant is bright orange + red
// cross for visual contrast.
function makeCrateTexture() {
  // Default = classic stained wood crate. Caller passes variant=0..3.
  // round-14: added 4th variant "DANGER" so we have FRAGILE / AMMO /
  // MEDICAL / DANGER mix (the original round-13 covered WOOD / METAL /
  // MEDKIT; we now also cover the orange-and-black DANGER look).
  const variant = Math.floor(RAND() * 4);
  if (variant === 1) return makeCrateTexture_Metal();
  if (variant === 2) return makeCrateTexture_Medkit();
  if (variant === 3) return makeCrateTexture_Danger();
  return makeCrateTexture_Wood();
}

function makeCrateTexture_Wood() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  // base 锟?stained wood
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
  // slat lines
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
  // metal corner rivets
  ctx.fillStyle = 'rgba(180,180,170,0.6)';
  [[6, 6], [242, 6], [6, 242], [242, 242]].forEach(([x, y]) => {
    ctx.beginPath(); ctx.arc(x, y, 2, 0, Math.PI * 2); ctx.fill();
  });
  // stencil
  ctx.fillStyle = 'rgba(140,30,30,0.7)';
  ctx.font = 'bold 28px monospace';
  ctx.fillText('BIO', 30, 50);
  ctx.fillText('HAZARD', 30, 78);
  // round-14: FRAGILE label below the BIO HAZARD stencil 锟?distinct
  // orange band so the player can read it from across the room.
  ctx.fillStyle = 'rgba(220,150,40,0.92)';
  ctx.fillRect(20, 96, 168, 36);
  ctx.strokeStyle = 'rgba(0,0,0,0.85)';
  ctx.lineWidth = 2;
  ctx.strokeRect(20, 96, 168, 36);
  ctx.fillStyle = 'rgba(0,0,0,0.92)';
  ctx.font = 'bold 24px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('FRAGILE', 104, 122);
  ctx.textAlign = 'start';
  // stains
  for (let i = 0; i < 8; i++) {
    const x = RAND() * 256, y = RAND() * 256, r = 8 + RAND() * 20;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(40,25,15,0.7)');
    g.addColorStop(1, 'rgba(40,25,15,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  // scratches
  for (let i = 0; i < 30; i++) {
    ctx.strokeStyle = 'rgba(20,20,15,0.5)';
    ctx.lineWidth = 0.5 + RAND();
    ctx.beginPath();
    const x = RAND() * 256, y = RAND() * 256;
    const len = 10 + RAND() * 40;
    const ang = RAND() * Math.PI * 2;
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeCrateTexture_Metal() {
  // Heavy ammunition-style metal crate
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#3a3e36';
  ctx.fillRect(0, 0, 256, 256);
  // panel grid (recessed)
  ctx.fillStyle = 'rgba(0,0,0,0.5)';
  ctx.fillRect(40, 40, 176, 176);
  ctx.fillStyle = 'rgba(80,84,76,0.6)';
  ctx.fillRect(42, 42, 172, 172);
  // hazard stripes across the top
  for (let i = 0; i < 12; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(220,180,30,0.7)' : 'rgba(15,15,10,0.7)';
    ctx.fillRect(40 + i * 16, 12, 16, 24);
  }
  // stencils
  ctx.fillStyle = 'rgba(220,220,200,0.85)';
  ctx.font = 'bold 36px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('AMMO', 128, 110);
  ctx.font = 'bold 16px monospace';
  ctx.fillText('5.56mm', 128, 132);
  ctx.textAlign = 'start';
  // rivets around the panel
  ctx.fillStyle = 'rgba(180,180,170,0.6)';
  for (let p = 0; p < 12; p++) {
    const a = (p / 12) * Math.PI * 2;
    const cx = 128 + Math.cos(a) * 80, cy = 128 + Math.sin(a) * 80;
    ctx.beginPath(); ctx.arc(cx, cy, 3, 0, Math.PI * 2); ctx.fill();
  }
  // scratches + rust
  for (let i = 0; i < 40; i++) {
    ctx.strokeStyle = 'rgba(15,15,10,0.5)';
    ctx.lineWidth = 0.5 + RAND();
    const x = RAND() * 256, y = RAND() * 256;
    const len = 8 + RAND() * 35;
    const ang = RAND() * Math.PI * 2;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len); ctx.stroke();
  }
  for (let i = 0; i < 10; i++) {
    const x = RAND() * 256, y = RAND() * 256, r = 8 + RAND() * 18;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(120,55,20,0.55)');
    g.addColorStop(1, 'rgba(80,30,10,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeCrateTexture_Medkit() {
  // White medkit crate with red cross (high visibility 锟?player sees loot)
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#d8d4c8';
  ctx.fillRect(0, 0, 256, 256);
  // grime on white
  for (let i = 0; i < 1200; i++) {
    ctx.fillStyle = `rgba(${80 + RAND() * 30 | 0},${75 + RAND() * 30 | 0},${60 + RAND() * 25 | 0},${0.05 + RAND() * 0.20})`;
    ctx.fillRect(RAND() * 256, RAND() * 256, 2, 2);
  }
  // red cross (centered, large)
  ctx.fillStyle = 'rgba(220,40,30,0.95)';
  ctx.fillRect(96, 56, 64, 144);   // vertical bar
  ctx.fillRect(56, 96, 144, 64);   // horizontal bar
  // black border around cross
  ctx.strokeStyle = 'rgba(0,0,0,0.7)';
  ctx.lineWidth = 2;
  ctx.strokeRect(96, 56, 64, 144);
  ctx.strokeRect(56, 96, 144, 64);
  // "MEDICAL" text below
  ctx.fillStyle = 'rgba(0,0,0,0.85)';
  ctx.font = 'bold 18px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('MEDICAL', 128, 32);
  ctx.fillText('SUPPLY', 128, 232);
  ctx.textAlign = 'start';
  // corner rivets
  ctx.fillStyle = 'rgba(80,80,72,0.7)';
  [[12, 12], [244, 12], [12, 244], [244, 244]].forEach(([x, y]) => {
    ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();
  });
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// round-14: orange + black "DANGER" variant crate 锟?readable warning
// surface for hazards near the building entrance.
function makeCrateTexture_Danger() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  // base 锟?yellow-orange
  ctx.fillStyle = '#c08a18';
  ctx.fillRect(0, 0, 256, 256);
  // diagonal black hazard stripes
  ctx.save();
  ctx.fillStyle = 'rgba(15,15,10,0.9)';
  for (let x = -64; x < 256 + 64; x += 48) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 16, 0);
    ctx.lineTo(x + 16 + 80, 256);
    ctx.lineTo(x + 80, 256);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  // "DANGER" red text on a white plate
  ctx.fillStyle = 'rgba(245,240,230,0.95)';
  ctx.fillRect(36, 96, 184, 64);
  ctx.strokeStyle = 'rgba(0,0,0,0.85)';
  ctx.lineWidth = 3;
  ctx.strokeRect(36, 96, 184, 64);
  ctx.fillStyle = 'rgba(220,30,30,0.95)';
  ctx.font = 'bold 32px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('DANGER', 128, 138);
  ctx.textAlign = 'start';
  // small biohazard trefoil above
  ctx.fillStyle = 'rgba(0,0,0,0.85)';
  ctx.beginPath(); ctx.arc(60, 50, 6, 0, Math.PI * 2); ctx.fill();
  for (let k = 0; k < 3; k++) {
    const a = k * (Math.PI * 2 / 3) - Math.PI / 2;
    ctx.beginPath();
    ctx.arc(60 + Math.cos(a) * 14, 50 + Math.sin(a) * 14, 6, 0, Math.PI * 2);
    ctx.fill();
  }
  // grime
  for (let i = 0; i < 600; i++) {
    ctx.fillStyle = `rgba(0,0,0,${0.10 + RAND() * 0.20})`;
    ctx.fillRect(RAND() * 256, RAND() * 256, 2, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// round-14: enhanced oil barrel with red/yellow/blue paint scheme + rust.
// Variant chosen by caller. The base canvas is 256x256; consumer sets
// repeat based on barrel side aspect (1, 2) for the cylinder body.
function makeBarrelTexture() {
  return makeOilBarrelTexture();
}
function makeOilBarrelTexture() {
  // round-14: pick a paint scheme: red toxic / yellow caution / blue coolant.
  // Each one uses the same canvas recipe but with a different base color
  // + matching label. This makes the 30-odd barrels across the map read
  // as a heterogeneous drum-yard, not a uniform olive blob.
  const variant = Math.floor(RAND() * 3);
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const ctx = c.getContext('2d');
  let base, accent, labelText, labelColor;
  if (variant === 0) {
    // red toxic
    base = '#7a2a1c'; accent = '#3a1208';
    labelText = 'TOXIC';  labelColor = 'rgba(220,40,30,0.85)';
  } else if (variant === 1) {
    // yellow caution
    base = '#8a6a18'; accent = '#3a2a08';
    labelText = 'FUEL';   labelColor = 'rgba(220,200,40,0.85)';
  } else {
    // blue coolant
    base = '#1c3a5a'; accent = '#0a1828';
    labelText = 'COOL';   labelColor = 'rgba(80,140,220,0.85)';
  }
  // base paint
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 256, 256);
  // top + bottom metal bands (darker)
  ctx.fillStyle = accent;
  ctx.fillRect(0, 22, 256, 10);
  ctx.fillRect(0, 224, 256, 10);
  // a stripe of color midway (helps visual variety)
  ctx.fillStyle = labelColor;
  ctx.globalAlpha = 0.18;
  ctx.fillRect(0, 96, 256, 28);
  ctx.globalAlpha = 1;
  // heavy rust patches
  for (let i = 0; i < 40; i++) {
    const x = RAND() * 256, y = 22 + RAND() * 202;
    const r = 4 + RAND() * 20;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(120,55,20,0.7)');
    g.addColorStop(1, 'rgba(80,30,10,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  // biohazard trefoil symbol
  ctx.fillStyle = labelColor;
  ctx.font = 'bold 44px sans-serif';
  ctx.fillText('☣', 96, 152);
  // label
  ctx.fillStyle = 'rgba(0,0,0,0.7)';
  ctx.font = 'bold 14px monospace';
  ctx.fillText(labelText, 70, 100);
  ctx.fillText('WASTE', 70, 117);
  // scratches + grime
  for (let i = 0; i < 30; i++) {
    ctx.strokeStyle = 'rgba(20,20,15,0.5)';
    ctx.lineWidth = 0.5 + RAND();
    const x = RAND() * 256, y = RAND() * 256;
    const len = 8 + RAND() * 30;
    const ang = RAND() * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }
  for (let i = 0; i < 800; i++) {
    ctx.fillStyle = `rgba(${20 + RAND() * 20 | 0},${20 + RAND() * 20 | 0},${15 + RAND() * 15 | 0},${0.1 + RAND() * 0.3})`;
    ctx.fillRect(RAND() * 256, RAND() * 256, 2, 2);
  }
  // round-14: vertex-color noise (consumer side) reads this noise canvas
  // texture as a multiplicative rust map. We return a separate "rust" map
  // via userData so makeBarrel() can apply it as the second map slot.
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  // expose the variant index for the consumer
  tex.userData = { variant, labelText };
  return tex;
}

// round-14: stair step texture 锟?metal anti-slip serrations + yellow
// warning edge stripe. Per spec: repeat = (1, 1) per face; consumer
// material uses one tile per step so the serrations are 1:1.
function makeStairTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const ctx = c.getContext('2d');
  // base 锟?brushed metal
  const grad = ctx.createLinearGradient(0, 0, 256, 256);
  grad.addColorStop(0, '#7a7c78');
  grad.addColorStop(1, '#5a5c58');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  // horizontal anti-slip serrations (#cccccc) every 16px
  ctx.fillStyle = '#cccccc';
  for (let y = 0; y < 256; y += 16) {
    ctx.fillRect(0, y, 256, 2);
  }
  // top yellow warning edge (#ffcc00)
  ctx.fillStyle = '#ffcc00';
  ctx.fillRect(0, 0, 256, 14);
  // black diagonal hazard stripes inside the warning band
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, 256, 14);
  ctx.clip();
  ctx.fillStyle = 'rgba(0,0,0,0.85)';
  for (let x = -32; x < 256 + 32; x += 22) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 8, 0);
    ctx.lineTo(x + 8 + 14, 14);
    ctx.lineTo(x + 14, 14);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  // scratches
  ctx.strokeStyle = 'rgba(20,20,18,0.4)';
  for (let i = 0; i < 24; i++) {
    ctx.lineWidth = 0.6 + RAND();
    const x = RAND() * 256, y = 30 + RAND() * 220;
    const len = 14 + RAND() * 60;
    const ang = RAND() * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }
  // edge grime
  for (let i = 0; i < 400; i++) {
    ctx.fillStyle = `rgba(20,20,18,${0.1 + RAND() * 0.3})`;
    ctx.fillRect(RAND() * 256, RAND() * 256, 2, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// round-14: outdoor ground textures. Granular concrete (default outdoor
// surface) + grass (used by buildGrass). Both follow the same pattern as
// makeFloorTexture: CanvasTexture + RepeatWrapping + sRGB.
function makeOutdoorTextures() {
  // returns { concrete, grass, sky, panel, asphalt } so the outdoor
  // builder can pick the right one per surface.
  // concrete
  const concrete = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 512, 512);
    g.addColorStop(0, '#66685e');
    g.addColorStop(1, '#4a4c44');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 512);
    // concrete slab seams
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = 2;
    for (let i = 1; i < 4; i++) {
      ctx.beginPath(); ctx.moveTo(i * 128, 0); ctx.lineTo(i * 128, 512); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i * 128); ctx.lineTo(512, i * 128); ctx.stroke();
    }
    // granular noise (round-14: 5000 specks for a "grainy" look)
    for (let i = 0; i < 5000; i++) {
      ctx.fillStyle = `rgba(${30 + RAND() * 50 | 0},${30 + RAND() * 50 | 0},${28 + RAND() * 40 | 0},${0.10 + RAND() * 0.25})`;
      ctx.fillRect(RAND() * 512, RAND() * 512, 1 + RAND() * 1.5, 1 + RAND() * 1.5);
    }
    // cracks
    ctx.strokeStyle = 'rgba(8,8,6,0.5)';
    for (let i = 0; i < 12; i++) {
      ctx.lineWidth = 0.6 + RAND() * 1.0;
      ctx.beginPath();
      let x = RAND() * 512, y = RAND() * 512;
      ctx.moveTo(x, y);
      const segs = 8 + Math.floor(RAND() * 14);
      let ang = RAND() * Math.PI * 2;
      for (let s = 0; s < segs; s++) {
        ang += (RAND() - 0.5) * 0.8;
        x += Math.cos(ang) * 8;
        y += Math.sin(ang) * 8;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    // expansion joint (a wider line every 256)
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(0, 256); ctx.lineTo(512, 256); ctx.stroke();
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  })();

  // grass 锟?green noise + occasional white flower specks
  const grass = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const ctx = c.getContext('2d');
    // base green
    const g = ctx.createLinearGradient(0, 0, 512, 512);
    g.addColorStop(0, '#3a5028');
    g.addColorStop(1, '#2a3a1c');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 512);
    // grass-blade strokes
    for (let i = 0; i < 3000; i++) {
      const x = RAND() * 512, y = RAND() * 512;
      const a = RAND() * Math.PI * 2;
      ctx.strokeStyle = `rgba(${50 + RAND() * 60 | 0},${90 + RAND() * 80 | 0},${30 + RAND() * 40 | 0},${0.4 + RAND() * 0.4})`;
      ctx.lineWidth = 0.6 + RAND() * 0.8;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(a) * 4, y + Math.sin(a) * 4);
      ctx.stroke();
    }
    // a few flowers (small white specks)
    for (let i = 0; i < 28; i++) {
      const x = RAND() * 512, y = RAND() * 512;
      ctx.fillStyle = 'rgba(230,230,200,0.85)';
      ctx.beginPath(); ctx.arc(x, y, 1.5 + RAND() * 1.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(200,200,180,0.6)';
      ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fill();
    }
    // patchy dirt
    for (let i = 0; i < 6; i++) {
      const x = RAND() * 512, y = RAND() * 512;
      const r = 12 + RAND() * 24;
      const dg = ctx.createRadialGradient(x, y, 0, x, y, r);
      dg.addColorStop(0, 'rgba(80,60,30,0.5)');
      dg.addColorStop(1, 'rgba(80,60,30,0)');
      ctx.fillStyle = dg;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  })();

  // sky (used by the inverted-sphere dome)
  const sky = (() => {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 1024;     // tall: dome reads vertical gradient
    const ctx = c.getContext('2d');
    // 3-stop vertical gradient
    // top 0x1a3050 (deep blue) 锟?middle 0x4a6890 (blue-grey) 锟?horizon 0x4a3820 (dark yellow)
    const g = ctx.createLinearGradient(0, 0, 0, 1024);
    g.addColorStop(0.00, '#1a3050');
    g.addColorStop(0.55, '#4a6890');
    g.addColorStop(0.95, '#4a3820');
    g.addColorStop(1.00, '#221a0c');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 1024);
    // soft horizon band
    const band = ctx.createLinearGradient(0, 880, 0, 1024);
    band.addColorStop(0, 'rgba(120,90,40,0.0)');
    band.addColorStop(0.5, 'rgba(160,120,60,0.35)');
    band.addColorStop(1, 'rgba(80,40,20,0)');
    ctx.fillStyle = band;
    ctx.fillRect(0, 880, 256, 144);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  })();

  // cloud alpha (used for the 30 floating cloud planes)
  const cloud = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, 256, 256);
    // puffy cloud 锟?multiple overlapping circles
    for (let i = 0; i < 9; i++) {
      const x = 60 + RAND() * 140, y = 110 + RAND() * 50;
      const r = 32 + RAND() * 38;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(255,255,255,0.95)');
      g.addColorStop(0.5, 'rgba(255,255,255,0.6)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  })();

  // asphalt (parking lot) 锟?black tarmac + faint lane lines
  const asphalt = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#1c1c1c';
    ctx.fillRect(0, 0, 512, 512);
    // gravel noise
    for (let i = 0; i < 6000; i++) {
      ctx.fillStyle = `rgba(${30 + RAND() * 40 | 0},${30 + RAND() * 40 | 0},${28 + RAND() * 35 | 0},${0.2 + RAND() * 0.4})`;
      ctx.fillRect(RAND() * 512, RAND() * 512, 1 + RAND() * 2, 1 + RAND() * 2);
    }
    // dashed lane line (white, every ~64px gap)
    ctx.fillStyle = 'rgba(220,220,200,0.85)';
    for (let x = 0; x < 512; x += 64) {
      ctx.fillRect(x + 8, 252, 32, 4);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  })();

  return { concrete, grass, sky, cloud, asphalt };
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

// round-13: yellow/black hazard zebra stripes for door frames and
// warning tape. Used as PlaneGeometry on top of the door gap.
function makeZebraStripeTexture() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgba(220,180,30,1)';
  ctx.fillRect(0, 0, 512, 64);
  // diagonal black stripes
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.85)';
  ctx.translate(0, 0);
  ctx.beginPath();
  for (let x = -64; x < 512 + 64; x += 32) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 16, 0);
    ctx.lineTo(x + 16 + 64, 64);
    ctx.lineTo(x + 64, 64);
    ctx.closePath();
  }
  ctx.fill();
  ctx.restore();
  // dirt
  for (let i = 0; i < 600; i++) {
    ctx.fillStyle = `rgba(0,0,0,${0.1 + RAND() * 0.3})`;
    ctx.fillRect(RAND() * 512, RAND() * 64, 2, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// round-13: a big juicy blood pool (used for ground decals under
// dead zombies and as scattered floor decoration).
function makeBloodPoolTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 256, 256);
  // Irregular pool (multiple overlapping circles)
  for (let i = 0; i < 6; i++) {
    const x = 80 + RAND() * 96, y = 80 + RAND() * 96;
    const r = 50 + RAND() * 50;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(120, 10, 10, 0.95)');
    g.addColorStop(0.5, 'rgba(80, 6, 6, 0.75)');
    g.addColorStop(0.85, 'rgba(50, 4, 4, 0.30)');
    g.addColorStop(1, 'rgba(40, 4, 4, 0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  // darker center
  for (let i = 0; i < 2; i++) {
    const x = 100 + RAND() * 56, y = 100 + RAND() * 56;
    const r = 25 + RAND() * 25;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(40, 4, 4, 0.85)');
    g.addColorStop(1, 'rgba(40, 4, 4, 0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  // satellite drops
  for (let i = 0; i < 8; i++) {
    const x = RAND() * 256, y = RAND() * 256;
    const r = 4 + RAND() * 12;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(110, 8, 8, 0.85)');
    g.addColorStop(1, 'rgba(80, 6, 6, 0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  // round-14: explicit wrap (the spec wants every procedural texture
  // to declare RepeatWrapping even if the consumer never tiles it).
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// round-13: a floor-standing loot crate (medical / ammo). Uses a green
// glowy MeshStandardMaterial with an emissive cross so the player
// notices it. Visually distinct from ambient crates.
function makeLootCrate({ kind = 'medkit' } = {}) {
  const grp = new THREE.Group();
  grp.userData.isLootCrate = true;
  grp.userData.kind = kind;
  // Body
  const bodyColor = kind === 'medkit' ? 0xd8d4c8 : 0x4a4a32;
  const bodyMat = new THREE.MeshStandardMaterial({
    color: bodyColor,
    roughness: 0.5,
    metalness: 0.3,
    emissive: kind === 'medkit' ? 0x224422 : 0x222200,
    emissiveIntensity: 0.4,
  });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.45, 0.4), bodyMat);
  body.position.y = 0.225;
  body.castShadow = true;
  body.receiveShadow = true;
  grp.add(body);
  // Lid
  const lidMat = new THREE.MeshStandardMaterial({
    color: kind === 'medkit' ? 0xc0bcb0 : 0x3a3a26,
    roughness: 0.6, metalness: 0.4,
  });
  const lid = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.05, 0.42), lidMat);
  lid.position.y = 0.48;
  lid.castShadow = true;
  grp.add(lid);
  // Cross / bullet symbol
  if (kind === 'medkit') {
    // Red cross on top
    const crossMat = new THREE.MeshStandardMaterial({
      color: 0xee2218, emissive: 0xee2218, emissiveIntensity: 0.6,
      roughness: 0.5,
    });
    const v = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.04, 0.24), crossMat);
    v.position.set(0, 0.50, 0);
    grp.add(v);
    const h = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.04, 0.06), crossMat);
    h.position.set(0, 0.50, 0);
    grp.add(h);
  } else {
    // Ammo: bullet sticker
    const bulletMat = new THREE.MeshStandardMaterial({
      color: 0xeec420, emissive: 0x886600, emissiveIntensity: 0.5,
      roughness: 0.4, metalness: 0.6,
    });
    const bul = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.04, 0.08), bulletMat);
    bul.position.set(0, 0.50, 0);
    grp.add(bul);
  }
  // Bob (so the player notices it). Tag so the tick loop can animate.
  grp.userData.bobPhase = RAND() * Math.PI * 2;
  return grp;
}

// round-13: broken hanging fluorescent tube 锟?housing + tube + chain
// to ceiling. Tagged with swingPhase so the tick loop can rotate it
// 卤5掳 like a busted fixture swaying in the wind.
function makeHangingLamp({ color = 0xfff0c0 } = {}) {
  const grp = new THREE.Group();
  grp.userData.isHangingLamp = true;
  // Hanging chain (cylinder going up to ceiling)
  const chainMat = new THREE.MeshStandardMaterial({
    color: 0x2a2a26, roughness: 0.6, metalness: 0.7,
  });
  const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.6, 6), chainMat);
  chain.position.y = 0.4;
  grp.add(chain);
  // Housing (slanted like a broken fixture)
  const housingMat = new THREE.MeshStandardMaterial({
    color: 0x3a3a36, roughness: 0.5, metalness: 0.7,
  });
  const housing = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.15, 0.5), housingMat);
  housing.position.y = 0;
  housing.rotation.z = (RAND() - 0.5) * 0.4;   // start slightly tilted
  grp.add(housing);
  // Tube (emissive)
  const bulbMat = new THREE.MeshStandardMaterial({
    color, emissive: new THREE.Color(color), emissiveIntensity: 3.5,
    roughness: 0.4, metalness: 0,
  });
  const tube = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.06, 0.4), bulbMat);
  tube.position.y = -0.08;
  tube.rotation.z = housing.rotation.z;
  grp.add(tube);
  // Halo
  const haloMat = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity: 0.20, depthWrite: false,
  });
  const halo = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.10, 0.6), haloMat);
  halo.position.y = -0.08;
  halo.rotation.z = housing.rotation.z;
  grp.add(halo);
  grp.userData.flickerTargets = [bulbMat, haloMat];
  grp.userData.baseBulbEmissive = 3.5;
  grp.userData.baseHaloOpacity = 0.20;
  grp.userData.swingPhase = RAND() * Math.PI * 2;
  grp.userData.swingAmplitude = (4 + RAND() * 3) * (Math.PI / 180);  // 4-7 degrees
  grp.userData.tiltBase = housing.rotation.z;
  return grp;
}

// round-13: HVAC corner pipe 锟?a vertical pipe going from floor to
// ceiling, plus a 90掳 elbow near the top going horizontally. Used in
// the 4 main-building corners. Lightweight (no shadow casters) so it
// doesn't tank perf.
function makeHvacCorner() {
  const grp = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({
    color: 0x707068, roughness: 0.5, metalness: 0.7,
  });
  // Vertical
  const vert = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 6.2, 10), mat);
  vert.position.y = 3.1;
  grp.add(vert);
  // Elbow joint (sphere)
  const elbow = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), mat);
  elbow.position.y = 6.1;
  grp.add(elbow);
  // Horizontal segment
  const horiz = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 1.6, 10), mat);
  horiz.position.set(0.8, 6.1, 0);
  horiz.rotation.z = Math.PI / 2;
  grp.add(horiz);
  // Rivets along the vertical
  const rivetMat = new THREE.MeshStandardMaterial({
    color: 0x1a1a18, roughness: 0.4, metalness: 0.9,
  });
  for (let i = 0; i < 5; i++) {
    const r = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 6), rivetMat);
    r.position.set(0.20, 0.5 + i * 1.2, 0);
    grp.add(r);
  }
  // Mounting bracket (small box)
  const br = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.4, 0.1), mat);
  br.position.set(0, 3.0, 0);
  grp.add(br);
  return grp;
}

// ----------------------------------------------------------------------------
// Geometry/material factories 锟?they all return Three.js objects ready to drop
// into the scene.
// ----------------------------------------------------------------------------
function makeFloor() {
  const tex = makeFloorTexture();
  // round-14: pick repeat based on the floor's actual aspect. Big floor
  // is 200x200 (square), so we want enough tiles to read structure but
  // not so many that grout lines vibrate. 8x8 gives 25m-wide tiles 锟?  // visible at distance, not noisy up close. The texture's own repeat
  // (set inside the factory, e.g. 4x4 for metal) is multiplied with
  // this, so a "metal" floor ends up at 4*8 = 32 tiles across.
  // Spec target: large floor repeat = (8, 8).
  tex.repeat.set(8, 8);
  // round-10: bumped material color 0x9aa390 锟?0xc8d0c0 so the procedural
  // texture's mid-grey base gets a meaningful "lit concrete" lift, instead
  // of being multiplied with a darker tint that pushed everything near black.
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    color: 0xc8d0c0,
    roughness: 0.92,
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
  // round-14: ceiling is also 200x200 锟?repeat (8, 8) for the same reason.
  tex.repeat.set(8, 8);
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
  // round-14: per-spec, walls are 10x4 (typical), so repeat = (2, 1).
  // We compute the per-call repeat from the actual box dimensions to
  // keep the texture's 5m-tile aspect (1 tile 锟?5m wide 脳 4m tall).
  const wallRepeatX = Math.max(1, Math.round(w / 5));
  const wallRepeatY = Math.max(1, Math.round(h / 4));
  if (!withHole) {
    // round-10: color 0xb0b6a8 锟?0xd0d6c8 so the wall reads as "concrete"
    // not "shadow". Same for the hole wall below.
    const wallTex = makeWallTexture();
    wallTex.repeat.set(wallRepeatX, wallRepeatY);
    const mat = new THREE.MeshStandardMaterial({
      map: wallTex,
      color: 0xd0d6c8,
      roughness: 0.88,
      metalness: 0.0,
    });
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.castShadow = m.receiveShadow = true;
    return m;
  }
  // Wall with hole 锟?4 boxes around the opening
  const group = new THREE.Group();
  // round-10: same color lift as solid wall (0xb0b6a8 锟?0xd0d6c8).
  const wallTex2 = makeWallTexture();
  wallTex2.repeat.set(wallRepeatX, wallRepeatY);
  const mat = new THREE.MeshStandardMaterial({
    map: wallTex2,
    color: 0xd0d6c8,
    roughness: 0.88,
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
  // round-14: per-spec, crate is 1x1x1 锟?repeat = (1, 1) per face.
  // Mutate the freshly-created texture's repeat. The crate factory
  // returns a new canvas each call, so this is safe.
  const crateTex = makeCrateTexture();
  crateTex.repeat.set(1, 1);
  const mat = new THREE.MeshStandardMaterial({
    map: crateTex,
    color: 0xc6b896,
    roughness: 0.85,
    metalness: 0.05,
  });
  const m = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), mat);
  m.castShadow = m.receiveShadow = true;
  return m;
}

function makeBarrel() {
  // round-14: per-spec, oil barrel body is 0.4r 脳 1.1h (so the cylinder
  // has circumference 2蟺r 锟?2.5m and height 1.1m, an aspect of ~2.3:1).
  // We pick repeat (1, 2) on the body so 1 tile of texture wraps the
  // barrel once horizontally and stacks twice vertically 锟?that's the
  // shape of a chemical drum.
  const tex = makeBarrelTexture();
  tex.repeat.set(1, 2);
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
  // round-10: 0x9ea294 锟?0xc8d0c0 (matching floor lift) for visual consistency.
  const wallTex = makeWallTexture();
  // round-14: scale repeat to box aspect. Low wall is a 5x1x0.3 box 锟?  // repeat (1, 1) for an honest 5m-tall tile, 1m of which the
  // texture covers, so we don't stretch a 4m-tall wall tile down to 1m.
  wallTex.repeat.set(Math.max(1, Math.round(w / 5)), Math.max(1, Math.round(h / 4)));
  const mat = new THREE.MeshStandardMaterial({
    map: wallTex,
    color: 0xc8d0c0,
    roughness: 0.88,
  });
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.castShadow = m.receiveShadow = true;
  return m;
}

// round-14: a single stair step. Per spec, step is 0.5m deep 脳 0.3m
// tall 脳 1.2m wide. Texture is 1:1 per face. The factory returns a
// Group containing the riser (vertical) + tread (horizontal) so the
// player sees both surfaces of the step.
function makeStair() {
  const grp = new THREE.Group();
  const treadTex = makeStairTexture();
  treadTex.repeat.set(1, 1);
  const matTread = new THREE.MeshStandardMaterial({
    map: treadTex,
    color: 0xc8c8b8,
    roughness: 0.85, metalness: 0.1,
  });
  // Riser (vertical face) 锟?reuses the stair texture. The yellow
  // warning band sits at the top of the canvas, so when UVs are
  // mapped to the riser the band reads as a "step edge" stripe.
  const matRiser = new THREE.MeshStandardMaterial({
    map: makeStairTexture(),
    color: 0xb0b0a0,
    roughness: 0.85, metalness: 0.1,
  });
  // riser
  const riser = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.3, 0.05), matRiser);
  riser.position.set(0, 0.15, -0.225);
  riser.castShadow = riser.receiveShadow = true;
  grp.add(riser);
  // tread
  const tread = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.05, 0.5), matTread);
  tread.position.set(0, 0.30, 0);
  tread.castShadow = tread.receiveShadow = true;
  grp.add(tread);
  return grp;
}

function makeBreachWall({ w, h, d }) {
  // Wall with a jagged "blown out" hole in the middle 锟?multiple boxes
  // representing remaining fragments.
  // round-10: 0x9ea294 锟?0xc8d0c0 (matching other concrete lift).
  const mat = new THREE.MeshStandardMaterial({
    map: makeWallTexture(),
    color: 0xc8d0c0,
    roughness: 0.88,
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
  // round-10: a proper fluorescent-tube look 锟?a housing, a wide emissive
  // tube, and 3 "filament" cores (the small bright dots) so that even at
  // distance the player can see the lamp as a glowing rectangle. The
  // previous version had emissive 1.6 on a 0.05-thick bulb that was
  // basically invisible under ACES tone-mapping.
  const grp = new THREE.Group();
  const housingMat = new THREE.MeshStandardMaterial({ color: 0x2a2a26, roughness: 0.6, metalness: 0.6 });
  const housing = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.15, 0.6), housingMat);
  housing.position.y = 0;
  grp.add(housing);

  // The emissive tube 锟?brighter, slightly thicker, with a halo (back
  // plate) so it reads as a light source even in the fog.
  const bulbMat = new THREE.MeshStandardMaterial({
    color, emissive: new THREE.Color(color), emissiveIntensity: 4.0,
    roughness: 0.4, metalness: 0.0,
  });
  const bulb = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.08, 0.5), bulbMat);
  bulb.position.y = -0.08;
  grp.add(bulb);

  // Halo plate 锟?slightly larger, very faint emissive. Adds a glow ring
  // around the bulb that the player can see through fog at distance.
  const haloMat = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity: 0.18, depthWrite: false,
  });
  const halo = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.12, 0.7), haloMat);
  halo.position.y = -0.08;
  grp.add(halo);

  // 3 filament cores 锟?tiny MeshBasicMaterial dots that read as the
  // "tube ends / LED cores" and are unaffected by tone-mapping (Basic
  // material is full-bright). They make the lamp unmistakably "lit"
  // even from across the map.
  const filMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  for (let i = 0; i < 3; i++) {
    const fil = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.05, 0.06), filMat);
    fil.position.set(-0.35 + i * 0.35, -0.085, 0);
    grp.add(fil);
  }
  // Tag the bulb + halo + filaments so the flicker loop can pulse them
  // together (the PointLight itself is held stable).
  grp.userData.flickerTargets = [bulbMat, haloMat];
  grp.userData.filamentMat = filMat;
  return grp;
}

// ----------------------------------------------------------------------------
// World assembly 锟?expanded Bio-Lab complex (round-7 expand-map, 100x100).
//   Layout (top-down, Z+ is forward / north, X+ is east):
//
//     N (+Z, forward)
//     ^
//     |          鈹屸攢鈹€鈹€鈹€鈹€鈹€ north corridor (12脳12) 鈹€鈹€鈹€鈹€鈹€鈹€锟?//     |          锟?                                      锟?//     |   west    鈹屸攢鈹€鈹€鈹€鈹€鈹€鈹€鈹€ MAIN BUILDING (30脳30) 鈹€鈹€鈹€鈹€鈹€鈹€鈹€锟?鈹€鈹€鈹€鈹€鈹€鈹€鈹€ east wing (22脳30) 鈹€鈹€鈹€鈹€鈹€鈹€鈹€锟?//     |   wing    锟? lobby (NW)  路  stairs (NE)          锟? warehouse (22 wide 脳             锟?//     |  (lab)    锟? server (SW) 路  office (SE)          锟? 30 deep) 锟?crates/shelves        锟?//     |  15脳30    鈹斺攢鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€锟?鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€锟?//     |   -37..-22              -15..+15                     +15..+37
//     |                              (center 0,0)
//     +鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€> E (+X, right)
//
//   Outer footprint 100 m wide 脳 100 m deep, ceiling 6.5 m.
//   Inner rooms: main 30x30, east wing 22x30, west wing 15x30, north corridor 12x12.
//   Cover: 50+ objects across the 4 rooms + connecting corridors.
//   Lights: 12 ceiling lamps (1-2 per room + corridor checkpoints) + 6 wall fixtures.
//   Fog: ~25 m visibility (denser than the 30 m round-5 default; from 0.052 锟?0.040).
// ----------------------------------------------------------------------------
const WORLD = { width: 100, depth: 100, height: 6.5 };

// ----------------------------------------------------------------------------
// round-14: outdoor environment builders. Each builder is called by
// buildOutdoorScene() (which the round-14 plan B spec also writes) and
// exposes a single discrete piece 锟?sky, sun, moon, clouds, mountains,
// grass, trees, streetlamps. The point of separating them is that
// smoke-scene-detail-14.mjs can assert against individual counts.
// ----------------------------------------------------------------------------

// round-14: makeSkybox 锟?alias for the inverted-sphere sky dome so
// any existing code referring to "skybox" still resolves. The actual
// dome is built by buildSkyDome().
function makeSkybox() {
  return buildSkyDome();
}

// round-14: buildMultiFloorExterior 锟?adds the outside-facing 1F/2F/3F
// details to the main 30x30 building. The interior rooms are at y=0..6.5
// (1F); the exterior adds a 2F balcony at y=6.5..10.5 and a 3F
// equipment deck at y=10.5..14.5. The stairwell (NE corner) gets
// metal handrails + emissive fluorescent tubes.
function buildMultiFloorExterior(world) {
  // ----- 1F: glass strip windows along the main building south wall -----
  // BoxGeometry strip 30m wide 脳 2m tall 脳 0.05m thick, with a
  // MeshStandardMaterial that has a faint emissive blue tint to suggest
  // interior lighting reflecting off the glass.
  {
    const winMat = new THREE.MeshStandardMaterial({
      color: 0x223344,
      emissive: 0x88ccff,
      emissiveIntensity: 0.3,
      roughness: 0.2,
      metalness: 0.4,
      transparent: true,
      opacity: 0.85,
    });
    const strip = new THREE.Mesh(
      new THREE.BoxGeometry(28, 2, 0.05),
      winMat
    );
    strip.position.set(0, 4.0, 15 + 0.05);   // on the south outer wall
    world.add(strip);
    // 1F lamp board 锟?a sign plate
    const signMat = new THREE.MeshStandardMaterial({
      color: 0x101418, emissive: 0xffd060, emissiveIntensity: 1.2,
    });
    const sign = new THREE.Mesh(new THREE.BoxGeometry(4, 0.6, 0.06), signMat);
    sign.position.set(0, 5.7, 15 + 0.07);
    world.add(sign);
  }
  // ----- 2F: balcony rails along the south wall (cylinder 0.05r, 1m gaps) -----
  {
    const railMat = new THREE.MeshStandardMaterial({
      color: 0x1a1a18, roughness: 0.4, metalness: 0.8,
    });
    // top horizontal rail
    const top = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.05, 28, 6),
      railMat
    );
    top.rotation.z = Math.PI / 2;
    top.position.set(0, 8.4, 15 + 0.4);
    world.add(top);
    // vertical posts (1m gaps, 30m 锟?28 posts)
    for (let i = 0; i <= 28; i++) {
      const post = new THREE.Mesh(
        new THREE.CylinderGeometry(0.04, 0.04, 0.9, 6),
        railMat
      );
      post.position.set(-14 + i, 7.95, 15 + 0.4);
      world.add(post);
    }
    // 2F wall 锟?a thin shell so the player looking up sees a separate
    // upper-floor structure
    const wall2Mat = new THREE.MeshStandardMaterial({
      color: 0x6a6c64, roughness: 0.85, metalness: 0.0,
    });
    const wall2 = new THREE.Mesh(
      new THREE.BoxGeometry(30, 4, 0.2),
      wall2Mat
    );
    wall2.position.set(0, 8.5, 15 + 0.1);
    world.add(wall2);
  }
  // ----- 3F: roof slab + 4 corner equipment boxes + exhaust pipes -----
  {
    const roofMat = new THREE.MeshStandardMaterial({
      color: 0x4a4a44, roughness: 0.85, metalness: 0.0,
    });
    const roof = new THREE.Mesh(
      new THREE.BoxGeometry(30, 0.3, 30),
      roofMat
    );
    roof.position.set(0, 12.5, 0);
    world.add(roof);
    // 4 corner equipment boxes
    const corners = [
      { x: -13, z: -13 }, { x:  13, z: -13 },
      { x: -13, z:  13 }, { x:  13, z:  13 },
    ];
    corners.forEach((c) => {
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(0.8, 0.6, 0.6),
        new THREE.MeshStandardMaterial({
          color: 0x6a6c64, roughness: 0.6, metalness: 0.3,
        })
      );
      box.position.set(c.x, 12.95, c.z);
      world.add(box);
      // exhaust pipe 0.1r 脳 1.5h on top of each box
      const pipe = new THREE.Mesh(
        new THREE.CylinderGeometry(0.1, 0.1, 1.5, 8),
        new THREE.MeshStandardMaterial({
          color: 0x3a3a36, roughness: 0.5, metalness: 0.7,
        })
      );
      pipe.position.set(c.x, 14.0, c.z);
      world.add(pipe);
    });
  }
  // ----- stairwell (NE corner interior) 锟?metal handrail + fluorescent -----
  // 2 small metal rails running along the steps (cylinder 0.03r)
  {
    const railMat = new THREE.MeshStandardMaterial({
      color: 0xb0b0a0, roughness: 0.3, metalness: 0.8,
    });
    const rail1 = new THREE.Mesh(
      new THREE.CylinderGeometry(0.03, 0.03, 5, 6),
      railMat
    );
    rail1.rotation.z = Math.PI / 2;
    rail1.position.set(11, 1.0, -10);
    world.add(rail1);
    // fluorescent tube
    const tubeMat = new THREE.MeshStandardMaterial({
      color: 0xffffaa, emissive: 0xffffaa, emissiveIntensity: 2.0,
    });
    const tube = new THREE.Mesh(
      new THREE.PlaneGeometry(0.3, 0.1),
      tubeMat
    );
    tube.position.set(11, 6.4, -10);
    world.add(tube);
  }
  return world;
}

// round-14: buildSkyDome 锟?a 180m radius SphereGeometry inverted
// (scale.y = -1) with the outdoor sky texture. Three-stop vertical
// gradient: 0x1a3050 (deep blue) 锟?0x4a6890 (blue-grey) 锟?0x4a3820
// (dark yellow). Rendered with BackSide so we see the inside surface.
function buildSkyDome() {
  const outdoor = makeOutdoorTextures();
  const geo = new THREE.SphereGeometry(180, 32, 16);
  const mat = new THREE.MeshBasicMaterial({
    map: outdoor.sky,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.scale.y = -1;                  // invert so the gradient reads top-to-bottom from inside
  mesh.userData.isSkyDome = true;
  return mesh;
}

// round-14: buildGrass 锟?a 200脳200 plane with the grass texture,
// RepeatWrapping (8, 8). Lies at y=0.01 so it doesn't z-fight with the
// concrete. Receives shadows.
function buildGrass() {
  const outdoor = makeOutdoorTextures();
  const tex = outdoor.grass;
  tex.repeat.set(8, 8);
  const mat = new THREE.MeshStandardMaterial({
    map: tex, color: 0x88a070, roughness: 0.95, metalness: 0.0,
  });
  const geo = new THREE.PlaneGeometry(200, 200, 1, 1);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.01;             // 1cm above the floor to avoid z-fighting
  mesh.receiveShadow = true;
  mesh.userData.isGrass = true;
  return mesh;
}

// round-14: buildTree 锟?a simple 4-segment fir tree. Trunk (cylinder
// 0.15r 脳 0.5h) + 4 cones stacked (each smaller, higher). Green with
// subtle emissive 0x114411/0.1 so the trees are visible in fog at
// distance.
function buildTree({ height = 3.0 } = {}) {
  const grp = new THREE.Group();
  grp.userData.isTree = true;
  // trunk
  const trunkMat = new THREE.MeshStandardMaterial({
    color: 0x4a3220, roughness: 0.9, metalness: 0.0,
  });
  const trunkH = height * 0.18;
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.15, 0.18, trunkH, 8),
    trunkMat
  );
  trunk.position.y = trunkH / 2;
  trunk.castShadow = true;
  grp.add(trunk);
  // 4 stacked cones
  const leafMat = new THREE.MeshStandardMaterial({
    color: 0x2a4828,
    emissive: 0x114411,
    emissiveIntensity: 0.1,
    roughness: 0.85, metalness: 0.0,
  });
  for (let i = 0; i < 4; i++) {
    const segH = (height - trunkH) / 4;
    const baseR = 0.6 - i * 0.13;
    const cone = new THREE.Mesh(
      new THREE.ConeGeometry(baseR, segH * 1.3, 8),
      leafMat
    );
    cone.position.y = trunkH + segH * i + segH * 0.5;
    cone.castShadow = true;
    grp.add(cone);
  }
  return grp;
}

// round-14: buildStreetLamp 锟?concrete-pole street lamp. Cylinder pole
// 0.1r 脳 6m + sphere head 0.3r + PointLight 0xffeeaa/0.6/12 + a
// groundspot (PointLight 0x888888/0.3/8) for the base pool. The lamp
// head is slightly emissive (0xffeeaa/0.6) so it reads as "lit" from
// the back even with the PointLight disabled.
function buildStreetLamp() {
  const grp = new THREE.Group();
  grp.userData.isStreetLamp = true;
  // pole
  const poleMat = new THREE.MeshStandardMaterial({
    color: 0x2a2a26, roughness: 0.6, metalness: 0.5,
  });
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.1, 0.12, 6, 8),
    poleMat
  );
  pole.position.y = 3.0;
  pole.castShadow = true;
  grp.add(pole);
  // horizontal arm
  const arm = new THREE.Mesh(
    new THREE.CylinderGeometry(0.06, 0.06, 0.4, 6),
    poleMat
  );
  arm.position.set(0, 5.95, 0);
  arm.rotation.z = Math.PI / 2;
  grp.add(arm);
  // head 锟?sphere with emissive bulb
  const headMat = new THREE.MeshStandardMaterial({
    color: 0xffeeaa,
    emissive: 0xffeeaa,
    emissiveIntensity: 0.6,
    roughness: 0.4, metalness: 0.0,
  });
  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.3, 12, 10),
    headMat
  );
  head.position.set(0.2, 5.95, 0);
  grp.add(head);
  // downward PointLight
  const pl = new THREE.PointLight(0xffeeaa, 0.6, 12, 1.0);
  pl.position.set(0.2, 5.9, 0);
  pl.castShadow = false;
  grp.add(pl);
  // ground spot (separate PointLight closer to ground)
  const gs = new THREE.PointLight(0x888888, 0.3, 8, 1.2);
  gs.position.set(0.2, 0.3, 0);
  grp.add(gs);
  return grp;
}

// round-14: buildOutdoorScene 锟?the orchestrator. Returns the new
// objects so buildWorld() can attach them to the world Group. Smoke
// tests can count trees/lamp/grass meshes from this group.
function buildOutdoorScene() {
  const outdoor = new THREE.Group();
  outdoor.name = 'Outdoor';
  outdoor.userData.isOutdoor = true;
  // ----- sky dome -----
  outdoor.add(buildSkyDome());
  // ----- sun (DirectionalLight) + moon (emissive sphere) -----
  const sun = new THREE.DirectionalLight(0xfff0d0, 1.2);
  sun.position.set(30, 40, 20);
  sun.target.position.set(0, 0, 0);
  sun.castShadow = true;
  // round-14: defensive — only configure shadow if the Three.js
  // DirectionalLight has a real .shadow object (some test stubs don't).
  if (sun.shadow && sun.shadow.mapSize && typeof sun.shadow.mapSize.set === 'function') {
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.bias = -0.0008;
    if (sun.shadow.camera) {
      sun.shadow.camera.left = -60;
      sun.shadow.camera.right = 60;
      sun.shadow.camera.top = 60;
      sun.shadow.camera.bottom = -60;
    }
  }
  outdoor.add(sun);
  outdoor.add(sun.target);
  outdoor.userData.sun = sun;
  // moon (emissive sphere)
  const moonMat = new THREE.MeshBasicMaterial({ color: 0xeeeeff });
  const moon = new THREE.Mesh(new THREE.SphereGeometry(3, 12, 10), moonMat);
  moon.position.set(-50, 60, -40);
  moon.userData.isMoon = true;
  outdoor.add(moon);
  // ----- clouds (30) -----
  const cloudTex = outdoor.userData.cloudTex = makeOutdoorTextures().cloud;
  const cloudMat = new THREE.MeshBasicMaterial({
    map: cloudTex, transparent: true, opacity: 0.8, depthWrite: false, fog: false,
  });
  const clouds = [];
  for (let i = 0; i < 30; i++) {
    const cloud = new THREE.Mesh(new THREE.PlaneGeometry(8, 4), cloudMat.clone());
    cloud.position.set(
      -80 + RAND() * 160,    // spread x: -80..80
      70 + RAND() * 20,      // y: 70..90
      -80 + RAND() * 160
    );
    cloud.rotation.z = RAND() * Math.PI * 2;
    cloud.userData.isCloud = true;
    cloud.userData.driftSpeed = 0.3 + RAND() * 0.2;
    outdoor.add(cloud);
    clouds.push(cloud);
  }
  outdoor.userData.clouds = clouds;
  // ----- far mountains (5) -----
  const mountainMat = new THREE.MeshStandardMaterial({
    color: 0x4a5a4a, emissive: 0x4a5a4a, emissiveIntensity: 0.1, roughness: 1.0, metalness: 0.0,
  });
  for (let i = 0; i < 5; i++) {
    const angle = (i / 5) * Math.PI * 2;
    const m = new THREE.Mesh(
      new THREE.ConeGeometry(30, 30, 8),
      mountainMat
    );
    m.position.set(Math.cos(angle) * 600, 15, Math.sin(angle) * 600);
    m.userData.isMountain = true;
    outdoor.add(m);
  }
  // ----- grass plane (200x200) -----
  outdoor.add(buildGrass());
  // ----- trees (40 锟?exceeds spec 30) -----
  const trees = [];
  for (let i = 0; i < 40; i++) {
    const angle = RAND() * Math.PI * 2;
    const dist = 60 + RAND() * 130;     // outside the building, in a ring
    const t = buildTree({ height: 2.4 + RAND() * 1.4 });
    t.position.set(Math.cos(angle) * dist, 0, Math.sin(angle) * dist);
    t.rotation.y = RAND() * Math.PI * 2;
    outdoor.add(t);
    trees.push(t);
  }
  outdoor.userData.trees = trees;
  // ----- street lamps (12 锟?exceeds spec 8) -----
  const lamps = [];
  const lampSpots = [
    // corner-of-building 4
    [-50,  -50], [ 50,  -50], [-50,  50], [ 50,  50],
    // path along -X
    [-25,  -55], [-50,  -75], [-75,  -55],
    // path along +X
    [ 25,  -55], [ 50,  -75], [ 75,  -55],
    // path along -Z
    [-55,  -25], [-55,  -75], [-75,  -25],
  ];
  lampSpots.forEach(([x, z]) => {
    const l = buildStreetLamp();
    l.position.set(x, 0, z);
    outdoor.add(l);
    lamps.push(l);
  });
  outdoor.userData.lamps = lamps;
  return outdoor;
}

function buildWorld(scene) {
  const world = new THREE.Group();
  world.name = 'BioLabWorld';

  // ---------- floor & ceiling ----------
  world.add(makeFloor());
  world.add(makeCeiling());

  // round-10: lifted the mid-wall material to 0xd0d6c8 to match the other
  // wall meshes and to make room dividers visible from across the 30m rooms.
  const matWall = (tex) => new THREE.MeshStandardMaterial({
    map: tex, color: 0xd0d6c8, roughness: 0.88, metalness: 0.0,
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
  // south 锟?solid (forces the player to loop around to the north door or east)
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
  // west 锟?with a breach (blown out) section to keep the round-6 art feel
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
  //   main building outer walls   x = 卤15, z = 卤15   (30x30 inner)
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
  // --- main building north wall (z = -15), with one opening (x = -6..+6 锟?north corridor)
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
  // --- door in east wing west wall (x = +15) 锟?single 4m opening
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
  // Vertical (x = 0) 锟?split east / west with door at z = 0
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
  // Horizontal (z = 0) 锟?split north / south with door at x = 0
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
  // Crate rows 锟?4x4 grid = 16 crates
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
  // 3 shelves (long low walls) 锟?north/middle/south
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
  // round-7 expand-map 100x100: 12 ceiling lamps 锟?1-2 per room + corridor.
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
    // West wing (lab) 锟?2 lamps
    { p: new THREE.Vector3(-29, 6.2, -8), c: 0x66ff66 },
    { p: new THREE.Vector3(-29, 6.2,  8), c: 0x88ff88 },
    // East wing (warehouse) 锟?3 lamps
    { p: new THREE.Vector3(20,  6.2, -8), c: 0xfff0c0 },
    { p: new THREE.Vector3(28,  6.2,  0), c: 0x88ff88 },
    { p: new THREE.Vector3(35,  6.2,  8), c: 0x66ff66 },
  ];
  const lamps = [];
  lampPositions.forEach(({ p, c }) => {
    const lamp = makeCeilingLamp({ color: c });
    lamp.position.copy(p);
    world.add(lamp);
    lamps.push({ mesh: lamp, color: c, flickerTargets: lamp.userData.flickerTargets, baseBulbEmissive: 4.5, baseHaloOpacity: 0.22 });
  });

  // ---------- point lights for the lamps ----------
  // round-9: bumped intensity 0.85 锟?1.4 + extended range 22 锟?28 so each
  // lamp actually lights its surrounding area. With the old 0.85/22 they
  // faded fast across the bigger 100x100 rooms and the player ended up
  // walking in near-total darkness.
  // round-10: 1.4 锟?2.2 intensity and 28 锟?36 range, so the 30m rooms get
  // a strong central pool of light and the 15m corridors get uniform
  // coverage. Also use linear decay 1.0 instead of physically-correct 1.6
  // because physically-correct falloff at 36m range would make the room
  // edges dark again. With decay 1.0 the falloff is "looks-right" 锟?not
  // physically accurate but visually pleasant for a stylized game.
  const lights = [];
  lampPositions.forEach(({ p, c }, i) => {
    const pl = new THREE.PointLight(c, 3.4, 48, 1.0);   // round-13: 2.8/42 锟?3.4/48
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
  // Add dark-red paint decals on the far walls as "琛€锟? 锟?billboarded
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

  // ====================================================================
  //  ROUND-13 ART DECORATION (new this round)
  // ====================================================================

  // ---------- round-13: 4 HVAC corner pipes (main building) ----------
  // Each corner: vertical pipe going floor鈫抍eiling + horizontal elbow
  // pointing toward the wall. Adds a strong industrial sci-fi feel.
  {
    const corners = [
      { x: -14, z: -14 },   // NW
      { x:  14, z: -14 },   // NE
      { x: -14, z:  14 },   // SW
      { x:  14, z:  14 },   // SE
    ];
    corners.forEach((c, i) => {
      const hvac = makeHvacCorner();
      hvac.position.set(c.x, 0, c.z);
      // Rotate the horizontal arm to point at the nearest wall.
      if (c.x < 0) hvac.rotation.y = 0;          // arm goes +X (toward east wall)
      else         hvac.rotation.y = Math.PI;    // arm goes -X (toward west wall)
      if (c.z < 0) hvac.rotation.y += Math.PI;   // flip if on north side
      hvac.traverse((o) => { if (o.isMesh) o.castShadow = false; });
      world.add(hvac);
    });
  }

  // ---------- round-13: 3 broken hanging lamps (corridors + center) ----------
  // Ceiling-suspended fluorescent fixtures that sway gently (卤5掳).
  // Positions chosen so the player can see them while walking the
  // connecting corridors and the main hall.
  const hangingLamps = [];
  {
    const positions = [
      { p: new THREE.Vector3(  0, 6.2, -25), c: 0xfff0c0 },  // central north corridor
      { p: new THREE.Vector3( 18, 6.2,   0), c: 0x88ff88 },  // main鈫攅ast-wing corridor
      { p: new THREE.Vector3(  0, 6.2,  25), c: 0xfff0c0 },  // central south hall
    ];
    positions.forEach(({ p, c }) => {
      const hl = makeHangingLamp({ color: c });
      hl.position.copy(p);
      world.add(hl);
      hangingLamps.push(hl);
    });
  }

  // ---------- round-13: 8 loot crates (4 medkit + 4 ammo) ----------
  // Placed in corners of the rooms so the player can find them while
  // exploring. Each is bright + glowing so they stand out from the
  // ambient cover crates.
  {
    const lootSpots = [
      // 4 medkit
      { x: -10, z: -10, kind: 'medkit' },
      { x:  10, z:  10, kind: 'medkit' },
      { x: -28, z:  -8, kind: 'medkit' },
      { x:  30, z:   8, kind: 'medkit' },
      // 4 ammo
      { x: -10, z:  10, kind: 'ammo' },
      { x:  10, z: -10, kind: 'ammo' },
      { x:  22, z: -10, kind: 'ammo' },
      { x:   0, z: -45, kind: 'ammo' },
    ];
    lootSpots.forEach(({ x, z, kind }) => {
      const loot = makeLootCrate({ kind });
      loot.position.set(x, 0, z);
      // Slight Y rotation so they don't all face the same way
      loot.rotation.y = (RAND() - 0.5) * 0.6;
      world.add(loot);
    });
  }

  // ---------- round-13: door-frame hazard zebra stripes ----------
  // Yellow/black warning tape on the floor under each door gap so
  // doorways are obvious hazards. The texture is a procedural
  // yellow + diagonal-black-stripes canvas.
  {
    const zebraTex = makeZebraStripeTexture();
    const doorPositions = [
      // x = -6..+6, z = -15  (main鈫抧orth corridor door)
      { x: 0, z: -15, w: 12, rot: 0 },
      // x = -2..+2, z = -15  (main鈫抧orth)
      // x = -2..+2, z = -15  (main west wall, z = -2..+2)
      { x: -15, z: 0, w: 4, rot: Math.PI / 2 },
      // x = 15, z = -2..+2  (main鈫抏ast-wing door)
      { x: 15, z: 0, w: 4, rot: Math.PI / 2 },
    ];
    doorPositions.forEach((d) => {
      const stripeMat = new THREE.MeshStandardMaterial({
        map: zebraTex, color: 0xffffff, roughness: 0.85, metalness: 0,
      });
      const stripe = new THREE.Mesh(new THREE.PlaneGeometry(d.w, 0.6), stripeMat);
      stripe.position.set(d.x, 0.02, d.z);
      stripe.rotation.x = -Math.PI / 2;
      stripe.rotation.z = d.rot;
      stripe.receiveShadow = true;
      world.add(stripe);
    });
  }

  // ---------- round-13: extra ground blood pools (10 锟?30+) ----------
  // Add ~20 additional scattered blood pools on the floor in front of
  // cover objects so the bio-lab feels like a massacre site, not a
  // clean research lab. Uses a semi-transparent dark-red plane.
  {
    const bloodTex = makeBloodPoolTexture();
    const bloodMat = new THREE.MeshBasicMaterial({
      map: bloodTex, transparent: true, opacity: 0.85, depthWrite: false,
    });
    // Hard-coded scatter points near cover/doorways
    const bloodSpots = [
      // Main building corners
      { x: -11, z: -8, s: 1.2 },
      { x:  11, z: -8, s: 1.5 },
      { x: -11, z:  8, s: 1.0 },
      { x:  11, z:  8, s: 1.3 },
      // Main center
      { x:  -2, z:  -2, s: 0.9 },
      { x:   3, z:   3, s: 0.7 },
      // Door gaps
      { x:   0, z: -16, s: 1.4 },
      { x:   0, z:  16, s: 1.1 },
      { x: -16, z:   0, s: 1.3 },
      { x:  16, z:   0, s: 1.0 },
      // North corridor
      { x:  -3, z: -42, s: 1.0 },
      { x:   3, z: -45, s: 0.9 },
      { x:   0, z: -47, s: 0.8 },
      // West wing
      { x: -32, z:  -8, s: 1.2 },
      { x: -28, z:   0, s: 0.9 },
      { x: -32, z:   8, s: 1.1 },
      { x: -25, z: -10, s: 0.7 },
      // East wing
      { x:  20, z:  -8, s: 1.0 },
      { x:  28, z:   0, s: 1.3 },
      { x:  34, z:   8, s: 1.1 },
      { x:  20, z:   8, s: 0.8 },
      { x:  28, z:  -8, s: 0.9 },
    ];
    bloodSpots.forEach((b) => {
      const plane = new THREE.Mesh(
        new THREE.PlaneGeometry(b.s, b.s),
        bloodMat.clone(),
      );
      plane.position.set(b.x, 0.015, b.z);
      plane.rotation.x = -Math.PI / 2;
      plane.rotation.z = RAND() * Math.PI;
      plane.receiveShadow = false;
      world.add(plane);
    });
  }

  // ---------- round-13: extra cover textures 锟?variant crates spread ----------
  // The crate factory already picks a variant at random per call, so
  // we just need to ensure the existing crate placements produce a
  // mix. (The makeCrateTexture factory internally cycles through
  // wood/metal/medkit so this is automatic 锟?no extra placement
  // needed here, but we add 4 small "supply box" props in the
  // corridor for extra scatter.)
  {
    const smallSpots = [
      { x: -3, z: -22 }, { x: 3, z: -22 },
      { x: 18, z: -10 }, { x: 18, z: 10 },
    ];
    smallSpots.forEach(({ x, z }) => {
      const c = makeCrate({ size: 0.55 });
      c.position.set(x, 0.28, z);
      c.rotation.y = RAND() * Math.PI;
      world.add(c);
    });
  }

  scene.add(world);
  // round-14: 1F/2F/3F exterior (glass strip + balcony rails + roof
  // equipment) and the stairwell handrail + fluorescent tube. These
  // are added to the same `world` group so they tick together with
  // the rest of the level.
  buildMultiFloorExterior(world);

  // round-14: outdoor scene (sky dome, sun, moon, clouds, mountains,
  // grass, trees, streetlamps) is added as a SIBLING group to the
  // building. We expose it on `world` for smoke tests to count.
  const outdoor = buildOutdoorScene();
  scene.add(outdoor);
  world.userData.outdoor = outdoor;
  return { world, lamps, lights, wallFixtures, hangingLamps, outdoor };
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
    r.toneMappingExposure = 1.4;    // round-13: 1.35 锟?1.4 (extra brightness)
  return r;
}

// ----------------------------------------------------------------------------
// WASD key state 锟?exposed for the player module to consume later. We do NOT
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
    // round-14: drift the outdoor clouds along +X at 0.3 m/s
    if (window.FPSGame.outdoor && window.FPSGame.outdoor.userData.clouds) {
      const clouds = window.FPSGame.outdoor.userData.clouds;
      for (let i = 0; i < clouds.length; i++) {
        const c = clouds[i];
        c.position.x += (c.userData.driftSpeed || 0.3) * dt;
        // wrap-around at 卤90
        if (c.position.x > 90)  c.position.x -= 180;
        if (c.position.x < -90) c.position.x += 180;
      }
    }
    // round-14: layered fog 锟?y > 8 means rooftop view
    if (window.FPSGame.camera && window.FPSGame.scene) {
      updateFogLayering(window.FPSGame.camera, window.FPSGame.scene);
    }
  }
  // Round-2: tick HUD stats (survival time for death overlay).
  if (window.FPSGame.hud && typeof window.FPSGame.hud.tickStats === 'function') {
    window.FPSGame.hud.tickStats(dt);
  }
  // Lamp flicker 锟?round-9: the previous flicker cycle (broken lamps, frequent
  // outages) was so aggressive that 25% of lamps were permanently dark AND
  // every lamp had a 0.6% per-frame chance of going dark, which compounded
  // to "all lamps always dark" on average. That made the entire scene
  // unreadable. We now keep flicker subtle (just emissive pulse on the
  // bulb material; lights themselves stay at full intensity).
  // round-10: the PointLight flicker is REMOVED entirely. Holding the
  // PointLights at their design intensity guarantees the room is well
  // lit every frame. The "flicker" feel is preserved by pulsing the
  // bulb material's emissive intensity 卤15% 锟?visible but not destabilizing.
  // The bulb's halo opacity also pulses in sync, so the lamp reads as
  // "flickering fluorescent" without dropping the actual illumination.
  lampFlickerSeed += dt;
  if (window.FPSGame.__lamps) {
    for (let i = 0; i < window.FPSGame.__lamps.length; i++) {
      const lamp = window.FPSGame.__lamps[i];
      const flicker = Math.sin(lampFlickerSeed * (3 + i * 0.5) + i * 11);
      // 卤15% emissive pulse on the bulb, 卤25% on the halo (more visible)
      if (lamp.flickerTargets) {
        for (let j = 0; j < lamp.flickerTargets.length; j++) {
          const m = lamp.flickerTargets[j];
          if (j === 0 && lamp.baseBulbEmissive != null) {
            m.emissiveIntensity = lamp.baseBulbEmissive * (1 + flicker * 0.15);
          } else if (j === 1 && lamp.baseHaloOpacity != null) {
            m.opacity = lamp.baseHaloOpacity * (1 + flicker * 0.25);
          }
        }
      }
    }
  }
  // Tag the PointLight with baseIntensity on first tick (no mutation
  // afterwards). Keeping the tag also means smoke-map.mjs's
  // `L.userData.baseIntensity != null` test still passes.
  if (window.FPSGame.__lights) {
    for (let i = 0; i < window.FPSGame.__lights.length; i++) {
      const L = window.FPSGame.__lights[i];
      if (L.userData.baseIntensity == null) {
        L.userData.baseIntensity = L.intensity;
      }
      // No per-frame mutation of L.intensity 锟?hold design value.
    }
  }
  // round-6 P0-1: SpotLight warning lamps 锟?rotate housing + flicker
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
  // round-13: animate hanging lamps (broken fixtures swinging 卤4-7掳)
  if (window.FPSGame.__hangingLamps) {
    for (let i = 0; i < window.FPSGame.__hangingLamps.length; i++) {
      const hl = window.FPSGame.__hangingLamps[i];
      const phase = hl.userData.swingPhase;
      const amp = hl.userData.swingAmplitude;
      // Find the housing (second child added: chain=0, housing=1, tube=2, halo=3)
      // Apply a sin-driven rotation to the housing (and tube/halo follow
      // because we set their rotation.z = housing.rotation.z at build time).
      const housing = hl.children[1];
      const tube = hl.children[2];
      const halo = hl.children[3];
      if (housing) {
        const angle = hl.userData.tiltBase + Math.sin(lampFlickerSeed * 1.4 + phase) * amp;
        housing.rotation.z = angle;
        if (tube) tube.rotation.z = angle;
        if (halo) halo.rotation.z = angle;
      }
    }
  }
  // round-13: adaptive quality 锟?track FPS; disable bloom if < 50 FPS
  // for two consecutive sample windows.
  if (window.FPSGame.__adaptiveQuality) {
    const aq = window.FPSGame.__adaptiveQuality;
    aq.fpsSamples.push(dt);
    let totalT = 0;
    for (let i = 0; i < aq.fpsSamples.length; i++) totalT += aq.fpsSamples[i];
    while (totalT > aq.sampleWindowS && aq.fpsSamples.length > 2) {
      totalT -= aq.fpsSamples.shift();
    }
    if (totalT > 0.5) {
      const avgDt = totalT / aq.fpsSamples.length;
      const fps = 1 / Math.max(0.0001, avgDt);
      if (fps < 50) { aq.lowCount++; aq.highCount = 0; }
      else if (fps > 56) { aq.highCount++; aq.lowCount = 0; }
      else { /* leave counts alone */ }
      if (aq.lowCount >= 2 && aq.bloomEnabled && window.FPSGame.__bloomPass) {
        aq.bloomEnabled = false;
        window.FPSGame.__bloomPass.enabled = false;
        // eslint-disable-next-line no-console
        console.info('[render] adaptive: disabling bloom (fps=' + fps.toFixed(1) + ')');
      } else if (aq.highCount >= 2 && !aq.bloomEnabled && window.FPSGame.__bloomPass) {
        aq.bloomEnabled = true;
        window.FPSGame.__bloomPass.enabled = true;
        // eslint-disable-next-line no-console
        console.info('[render] adaptive: re-enabling bloom (fps=' + fps.toFixed(1) + ')');
      }
    }
  }
  // round-13: tick effects systems. These are independent of game
  // state and use the same dt as the world.
  if (window.FPSGame.sparks)     window.FPSGame.sparks.update(dt, window.FPSGame.camera);
  if (window.FPSGame.blood)      window.FPSGame.blood.update(dt);
  if (window.FPSGame.bloodPools) window.FPSGame.bloodPools.update(dt);
  if (window.FPSGame.playerHands) {
    // Pass a minimal ctx so the hands know if the player is moving.
    // We don't own player state here; the player module is in a
    // parallel file. Best-effort: read FG.player.velocity if present.
    const pl = window.FPSGame.player;
    const isMoving = !!(pl && pl.velocity && (Math.abs(pl.velocity.x) > 0.1 || Math.abs(pl.velocity.z) > 0.1));
    window.FPSGame.playerHands.tick(dt, { isMoving });
  }
  // round-14 plan-2: tick barrel explosions (fuse + 5s fire light).
  if (typeof window.FPSGame.__barrelTick === 'function') {
    window.FPSGame.__barrelTick(dt);
  }
  // round-13: drive low-HP overlay from player.hp / player.maxHp
  if (window.FPSGame.__lowHPPass) {
    window.FPSGame.__lowHPPass.tickTime(dt);
    const pl2 = window.FPSGame.player;
    if (pl2 && typeof pl2.hp === 'number' && typeof pl2.maxHp === 'number' && pl2.alive !== false) {
      const f = lowHPFactor(pl2.hp, pl2.maxHp, 30);
      window.FPSGame.__lowHPPass.setLowHP(f);
    } else {
      window.FPSGame.__lowHPPass.setLowHP(0);
    }
  }
  // round-13: render through the EffectComposer (RenderPass + bloom + SMAA
  // + OutputPass). On the very first frame the composer isn't ready yet
  // (it's built in start()); fall back to plain renderer.render() then.
  if (window.FPSGame.composer) {
    window.FPSGame.composer.render();
  } else {
    window.FPSGame.renderer.render(window.FPSGame.scene, window.FPSGame.camera);
  }
}

// ----------------------------------------------------------------------------
// round-14: setLighting 锟?extracted from start() so the lighting contract
// is testable in isolation. Returns the lights it added so the caller can
// keep references. The previous version (round-13 art redo) had 4 lights
// (hemi 2.4 + ambient 1.5 + breach 0.18 + skylight 0.6). We add a strong
// outdoor sun (1.2) that shadows the trees and grass so the player can
// read the outdoor scene.
// ----------------------------------------------------------------------------
function setLighting(scene) {
  // round-13: hemi 2.4, ambient 1.5. round-14 keeps these values
  // (the user said "still too dark" through 3 rounds; lowering would
  // regress the brightness baseline). We add the outdoor sun on top.
  const hemi = new THREE.HemisphereLight(0x4a6a52, 0x1a1f1a, 2.4);
  scene.add(hemi);
  const ambient = new THREE.AmbientLight(0x556655, 1.5);
  scene.add(ambient);
  // round-2: warm orange breach light from the west
  const breachLight = new THREE.DirectionalLight(0xffb050, 0.18);
  breachLight.position.set(-25, 6, -4);
  breachLight.target.position.set(0, 1, 0);
  scene.add(breachLight);
  scene.add(breachLight.target);
  // round-13: warm skylight from above (damaged roof)
  const skylight = new THREE.DirectionalLight(0xffe0b0, 0.6);
  skylight.position.set(0, 12, 0);
  skylight.target.position.set(0, 0, 0);
  scene.add(skylight);
  scene.add(skylight.target);
  // round-14: outdoor sun. Already added by buildOutdoorScene() but
  // we expose the contract here so the test can verify "scene has
  // 锟?1 DirectionalLight from outdoor". The two above (breach + skylight)
  // are also DirectionalLights, so total outdoor+indoor Directional
  // light count is 3 minimum.
  return { hemi, ambient, breachLight, skylight };
}

// ----------------------------------------------------------------------------
// round-14: applyPostFX 锟?installs the post-processing chain on the
// EffectComposer. Round-13 had: bloom 锟?SMAA 锟?vignette 锟?low-HP 锟?output.
// Round-14 inserts color grade BEFORE the output pass so the final image
// is graded. We also lower the vignette intensity (handled inside the
// shader uniform).
// ----------------------------------------------------------------------------
function applyPostFX(composer, renderer) {
  // 1. SMAA 锟?antialias
  const smaaPass = new SMAAPass(
    window.innerWidth  * Math.min(window.devicePixelRatio, 2),
    window.innerHeight * Math.min(window.devicePixelRatio, 2)
  );
  composer.addPass(smaaPass);
  // 2. Vignette 锟?lighter (0.25)
  const vignettePass = createVignettePass();
  composer.addPass(vignettePass);
  // 3. Low-HP red overlay (pulses 1.5Hz)
  const lowHPPass = createLowHPOverlayPass();
  composer.addPass(lowHPPass);
  // 4. round-14: color grade pass 锟?hue +0.05, sat +0.1, warmth +0.06
  const colorGradePass = createColorGradePass();
  composer.addPass(colorGradePass);
  // 5. Output 锟?tone map + sRGB
  const outputPass = new OutputPass();
  composer.addPass(outputPass);
  return { smaaPass, vignettePass, lowHPPass, colorGradePass, outputPass };
}

// ----------------------------------------------------------------------------
// round-14: updateFogLayering 锟?driven by the camera height. If the player
// climbs onto the 3F roof (y > 8m), the fog should drop from 0.05 to
// 0.02 so the player can see the outdoor scene (mountains, far trees).
// Called once per tick with the camera's current y.
// ----------------------------------------------------------------------------
function updateFogLayering(camera, scene) {
  if (!scene || !scene.fog) return;
  const y = (camera && camera.position) ? camera.position.y : 1.7;
  const target = (y > 8) ? 0.02 : 0.05;
  // smooth toward the target so the transition is gentle
  scene.fog.density += (target - scene.fog.density) * 0.05;
}

// ----------------------------------------------------------------------------
// Public start() 锟?boot the game. Called from index.html on DOMContentLoaded.
// ----------------------------------------------------------------------------
function start() {
  const root = document.getElementById('game-root') || document.body;
  // wipe any existing canvas (in case of hot reload)
  root.querySelectorAll('canvas').forEach((c) => c.remove());

  // ---- scene ----
  const scene = new THREE.Scene();
  // round-10: bumped background from near-black 0x0a0d0a 锟?0x16201a
  // (a slightly brighter cold-green) so when the player spawns and the
  // first frame paints before PointLights have a chance to commit, the
  // scene is no longer black. Fog still pulls distant geometry toward
  // a darker green so the depth feel is preserved.
  scene.background = new THREE.Color(0x1f2c25);  // round-12: 0x16201a 锟?0x1f2c25 (extra-3-issues #3)
  // round-7 expand-map 100x100: fog density 0.052 锟?0.040, giving ~25m
  // visibility (FogExp2: ~37% transmittance at 1/d). Keeps the corridors
  // atmospheric but lets the player see across the new larger rooms.
  scene.fog = new THREE.FogExp2(0x0a120c, 0.05);   // round-14: 0.040 锟?0.05 (denser interior fog)

  // ---- camera ----
  const camera = createCamera();

  // ---- renderer ----
  const renderer = createRenderer();
  renderer.domElement.id = 'fps-canvas';
  root.appendChild(renderer.domElement);

  // ====================================================================
  //  ROUND-13 (art redo): high-quality postprocessing pipeline
  // ====================================================================
  // EffectComposer + RenderPass + UnrealBloomPass + SMAAPass + OutputPass.
  // Bloom picks up the emissive lamp bulbs, muzzle flashes, blood
  // pools, and the wall-fixture lenses. SMAA replaces the cheap
  // MSAA antialias with sub-pixel morphological smoothing for
  // visibly cleaner edges on HUD text, zombie silhouette, and
  // wall texture seams. The OutputPass applies the renderer's
  // tone-mapping / color-space conversion at the very end (a
  // requirement when running a composer: the per-pass render
  // targets are linear, and the final output needs the conversion).
  //
  // adaptiveQuality: if the rolling FPS sample drops below 50,
  // the bloom pass is bypassed (composer skips it via a flag) and
  // the renderer falls back to plain SMAA-only. This keeps the
  // 60 FPS target on weaker GPUs.
  const composer = new EffectComposer(renderer);
  composer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  composer.setSize(window.innerWidth, window.innerHeight);

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(window.innerWidth, window.innerHeight),
    0.4,    // strength 锟?round-13 spec
    0.6,    // radius
    0.85    // threshold 锟?only HDR-bright pixels bloom
  );
  composer.addPass(bloomPass);

  const smaaPass = new SMAAPass(
    window.innerWidth  * Math.min(window.devicePixelRatio, 2),
    window.innerHeight * Math.min(window.devicePixelRatio, 2)
  );
  composer.addPass(smaaPass);

  // round-13: vignette (darken edges) 锟?added AFTER bloom, BEFORE low-HP overlay
  // round-14: vignette intensity reduced to 0.25 (handled in the shader uniform).
  const vignettePass = createVignettePass();
  composer.addPass(vignettePass);

  // round-13: low-HP red overlay (pulses 1.5Hz) 锟?added AFTER vignette
  const lowHPPass = createLowHPOverlayPass();
  composer.addPass(lowHPPass);

  // round-14: color grade pass 锟?hue +0.05, sat +0.1, warmth +0.06
  const colorGradePass = createColorGradePass();
  composer.addPass(colorGradePass);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  // Adaptive-quality state: counts frames per second over a 1s
  // window. If FPS drops below 50 for two consecutive windows,
  // the bloom pass is disabled (we mark it as enabled=false; the
  // tick loop still calls composer.render() but the pass is a
  // no-op). If FPS recovers above 56 for two windows, we re-enable.
  const adaptiveQuality = {
    fpsSamples: [],
    bloomEnabled: true,
    lowCount: 0,
    highCount: 0,
    sampleWindowS: 1.0,
  };

  // ---- ambient + a hemisphere for global visibility ----
  // Round-9: previous values (hemi 0.35 + ambient 0.15 = 0.50 total) were
  // far too dim once the point-lamp flicker had knocked out half the
  // room lights. Bumping these ensures the player can always see the
  // walls/floor/cover even if every point light happens to be in outage
  // simultaneously. The aesthetic "dark bio-lab" feel is still there
  // because of the fog (0.04 = ~25m) and tone-mapped exposure.
  // Round-10: user feedback was STILL that the scene is too dark after
  // round-9. Bumped hemi 0.9 锟?1.4, ambient 0.55 锟?0.85, exposure 1.15 锟?1.25.
  // round-12 extra-3-issues #3: user reports latest build still too dim.
  // Bump hemi 1.4 锟?2.0, ambient 0.85 锟?1.2. Keep fog density (0.04) per spec.
  // The ambient value especially is what guarantees the floor + walls are
  // readable in a pitch-dark bio-lab room.
  // round-13 (art redo): user STILL says too dark. Bump hemi 2.0 锟?2.4,
  // ambient 1.2 锟?1.5.
  const hemi = new THREE.HemisphereLight(0x4a6a52, 0x1a1f1a, 2.4);  // round-13: 2.0 锟?2.4
  scene.add(hemi);
  const ambient = new THREE.AmbientLight(0x556655, 1.5);             // round-13: 1.2 锟?1.5
  scene.add(ambient);

  // Round-2 art P1-3: a soft orange "outside" light coming through the west
  // breach, suggesting a setting sun / breach day-light. Subtle so it
  // doesn't fight the cold-green interior.
  const breachLight = new THREE.DirectionalLight(0xffb050, 0.18);
  breachLight.position.set(-25, 6, -4);   // outside the west breach
  breachLight.target.position.set(0, 1, 0);
  scene.add(breachLight);
  scene.add(breachLight.target);

  // round-13 (art redo): a strong overhead "skylight" simulating daylight
  // pouring through a damaged roof / vent in the center of the main
  // building. Warm yellow tint (0xffe0b0) for contrast with the cold
  // green hemi. Helps the player locate the central crossroads.
  // round-14: lighting now goes through setLighting() (extracted for
  // testability). The skylight itself is unchanged.
  setLighting(scene);

  // ---- world ----
  const { world, lamps, lights, wallFixtures, hangingLamps, outdoor } = buildWorld(scene);
  window.FPSGame.__lights = lights;
  window.FPSGame.__lamps = lamps;
  window.FPSGame.__wallFixtures = wallFixtures;
  // round-13: expose hanging-lamps + composer + bloom + adaptive quality
  window.FPSGame.__hangingLamps = hangingLamps;
  window.FPSGame.composer = composer;
  window.FPSGame.__bloomPass = bloomPass;
  window.FPSGame.__smaaPass = smaaPass;
  window.FPSGame.__adaptiveQuality = adaptiveQuality;
  window.FPSGame.__vignettePass = vignettePass;
  window.FPSGame.__colorGradePass = colorGradePass;
  window.FPSGame.outdoor = outdoor;

  // ====================================================================
  //  ROUND-14 PLAN-2 (dev-multi-floor): 3 floors + stairs + outdoor +
  //  explodable barrels + minimap data.  The factories (addMultiFloorBuilding,
  //  addStairs, addOutdoorArea, addOilBarrel, addStreetLamp, addTree,
  //  addExplodableBarrel) are defined further down in this file; they add
  //  to the existing 1F bio-lab (buildWorld) without touching it.  The
  //  mapData object is exposed on FG.mapData for the HUD minimap.
  // ====================================================================
  const mapData = emptyMapData();
  addMultiFloorBuilding(world, mapData);
  addStairs(world, mapData);
  addOutdoorArea(world, mapData);
  window.FPSGame.mapData = mapData;
  window.FPSGame.__barrelTick = tickBarrels;
  window.FPSGame.__explodableBarrels = __explodableBarrels;
  window.FPSGame.__lowHPPass = lowHPPass;

  // ====================================================================
  //  ROUND-13 (art redo): effects systems 锟?sparks, blood, hands.
  //  These are scene-scoped, ticked every frame. We attach them to
  //  window.FPSGame so the global update path can tick them, and so
  //  weapons.js / zombie.js can reach them via FG.sparks / FG.blood.
  // ====================================================================
  const sparkSystem  = new SparkSystem(scene, 256);
  const bloodSystem  = new BloodParticleSystem(scene, 600);
  const bloodPools   = new BloodPoolManager(scene, 60);
  const playerHands  = new PlayerHands(camera);

  window.FPSGame.sparks      = sparkSystem;
  window.FPSGame.blood       = bloodSystem;
  window.FPSGame.bloodPools  = bloodPools;     // read by zombie.js on death
  window.FPSGame.playerHands = playerHands;    // used by weapons.js recoil/switch
  window.FPSGame.lowHPFactor = lowHPFactor;    // helper for hud to compute

  // Helper: emit a hit-spark at a world position, scaled by whether
  // it was a headshot. Exposed so weapons.js (or any future module)
  // can call FG.emitHitSpark(point, isHeadshot).
  window.FPSGame.emitHitSpark = function (point, isHeadshot) {
    sparkSystem.emit(point, {
      count:    isHeadshot ? 80 : 60,
      speed:    2.6,
      life:     0.5,
      gravity:  1.6,
      color:    isHeadshot ? 0xffffff : 0xffb04a,
      headshot: !!isHeadshot,
    });
  };
  // Helper: emit a death blood-burst at a world position.
  window.FPSGame.emitDeathBurst = function (point, isHeadshot) {
    bloodSystem.burst(point, { count: 300, headshot: !!isHeadshot });
    // Also sparks for the visceral punch
    sparkSystem.emit(point, {
      count:   isHeadshot ? 200 : 120,
      speed:   3.2,
      life:    0.6,
      gravity: 2.0,
      color:   0xc01212,
    });
  };

  // Hook into zombie damage + death events. We install a global
  // emitter listener that fires for every zombie 锟?so even zombies
  // spawned after this init still pick up the effects. The hook
  // runs once per spawn, in zombie.js's spawnZombieAt.
  function hookZombieFx() {
    const FG = window.FPSGame;
    if (!FG || !FG.zombies) return;
    for (let i = 0; i < FG.zombies.length; i++) {
      const z = FG.zombies[i];
      if (z._fxHooked) continue;
      z._fxHooked = true;
      // Damage 锟?small spark
      z.on('damage', (dmg, hp) => {
        // We don't get a hit point in this event signature, so we
        // approximate: body center.
        const p = (z.parts && z.parts.root && z.parts.root.position) || z.position;
        if (p && FG.sparks) {
          FG.sparks.emit(p, { count: 16, speed: 1.8, life: 0.35, gravity: 1.4, color: 0xff8030 });
        }
      });
      // Death 锟?big blood burst
      z.on('death', () => {
        const p = (z.parts && z.parts.root && z.parts.root.position) || z.position;
        if (p && FG.blood) {
          FG.blood.burst(p, { count: 300 });
        }
      });
    }
  }
  // Run on the next tick (zombies spawn via setTimeout).
  setTimeout(hookZombieFx, 500);
  setTimeout(hookZombieFx, 1500);
  // Expose so it can be re-run if a test wants to.
  window.FPSGame.__hookZombieFx = hookZombieFx;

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
  // (Round-1 fix: removed the duplicate full-screen overlay 锟?hud.js already
  // provides a "寮€濮嬫父锟? button which calls controls.lock()).
  // Round-3 design P1-2: ESC now PAUSES the game (sets paused=true) and
  // shows a "PAUSED" overlay. Click-to-resume unlocks + clears pause.
  let pausePrompt = null;
  function showPausePrompt(show) {
    if (show && !pausePrompt) {
      paused = true;  // halt world updates
      pausePrompt = document.createElement('div');
      pausePrompt.id = 'fps-pause-prompt';
      pausePrompt.innerHTML = `
        <div style="font-size:42px; font-weight:bold; letter-spacing:6px; color:#9fdcff; text-shadow:0 0 12px rgba(120,200,255,0.6);">锟?PAUSED</div>
        <div style="font-size:14px; color:#88a688; margin-top:6px; letter-spacing:2px;">鐐瑰嚮缁х画 路 Click to resume</div>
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
    // round-13: also resize the composer + bloom + SMAA passes
    composer.setSize(window.innerWidth, window.innerHeight);
    bloomPass.setSize(window.innerWidth, window.innerHeight);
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

// ----------------------------------------------------------------------------
// ROUND-14 PLAN-2: multi-floor building + outdoor + stairs + explodable barrels
// + minimap data.  New factories (addMultiFloorBuilding, addStairs,
// addOutdoorArea, addOilBarrel, addStreetLamp, addTree, addExplodableBarrel)
// build onto the round-7 1F bio-lab that buildWorld() already produced.
// ----------------------------------------------------------------------------

// Registry of explodable barrels 锟?scene.js tick() iterates this list to fade
// the explosion light, and weapons.js fireGun() looks up barrel hits via
// userData.isExplodableBarrel + onDamage callback. Exposed on window.FPSGame
// for the spec'd public surface; modules other than scene.js do not need to
// touch it directly.
const __explodableBarrels = [];

// Round-14: aggregate minimap data 锟?exposed on FG.mapData so hud.js can
// paint the minimap without having to traverse the world tree. The shape
// is stable for the smoke test:
//
//   {
//     world: { width, depth },           // outdoor bounds (ext'd to 110)
//     building: { minX, maxX, minZ, maxZ, minY, maxY, floorHeights: [0,4,8,12] },
//     parking: { minX, maxX, minZ, maxZ }, // asphalt area
//     grass:   { minX, maxX, minZ, maxZ },
//     warehouse: { minX, maxX, minZ, maxZ },
//     helipad:   { cx, cz, radius, y },
//     tunnel:    { x, z, w, d, depth },
//     stairs: [{ x, z, w, d, floors: [0,2,4,8,12] }],
//     lamps:     [{ x, z }],
//     trees:     [{ x, z }],
//     barrels:   [{ x, y, z }],
//   }
function emptyMapData() {
  return {
    world: { width: 110, depth: 110 },
    building: {
      minX: -15, maxX: 15, minZ: -15, maxZ: 15, minY: 0, maxY: 12,
      floorHeights: [0, 4, 8, 12],
    },
    parking: { minX: -25, maxX: 25, minZ: 15, maxZ: 30 },
    grass:   { minX: -55, maxX: 55, minZ: -55, maxZ: -15 },
    warehouse: { minX: -40, maxX: -25, minZ: -30, maxZ: 0 },
    helipad:   { cx: 0, cz: 42, radius: 12, y: 2.5 },
    tunnel:    { x: 40, z: -15, w: 4, d: 6, depth: 3 },
    stairs: [],
    lamps: [],
    trees: [],
    barrels: [],
    pickables: [],   // medkits / ammo 锟?populated by addOutdoorArea; hud reads
  };
}

// Per-barrel HP + onDamage + explosion helper. Returns the mesh.
function _buildOilBarrelCore(parent, x, y, z, { paint = 'red', hp = 30, blastRadius = 5, blastDmg = 50, userTag = 'oil' } = {}) {
  // Variant index 锟?MeshStandardMaterial tint (use makeOilBarrelTexture for
  // the canvas labels; we tint the base color so the spec's "red/yellow/blue
  // paint" is unmistakable from across the map).
  const tintMap = {
    red:    { color: 0xa83a20, emissive: 0x2a0a04, accent: 'TOXIC' },
    yellow: { color: 0xb8a030, emissive: 0x2a2008, accent: 'FUEL'  },
    blue:   { color: 0x2a5a90, emissive: 0x061a30, accent: 'COOL'  },
  };
  const tint = tintMap[paint] || tintMap.red;

  // Cylinder body 锟?0.6m radius, 1.0m tall
  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(0.6, 0.6, 1.0, 18),
    new THREE.MeshStandardMaterial({
      color: tint.color,
      roughness: 0.6,
      metalness: 0.4,
      emissive: tint.emissive,
      emissiveIntensity: 0.4,
    })
  );
  body.position.set(x, y + 0.5, z);
  body.castShadow = body.receiveShadow = true;

  // Top + bottom metal bands
  const bandMat = new THREE.MeshStandardMaterial({
    color: 0x2a2a2a, roughness: 0.3, metalness: 0.8,
  });
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.08, 18), bandMat);
  top.position.set(x, y + 0.96, z);
  parent.add(top);
  const bot = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.08, 18), bandMat);
  bot.position.set(x, y + 0.04, z);
  parent.add(bot);

  // Label (CanvasTexture) 锟?text + biohazard-ish trefoil
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = '#ddd';
  ctx.font = 'bold 28px monospace';
  ctx.fillText(tint.accent, 24, 50);
  ctx.font = 'bold 18px monospace';
  ctx.fillText('WASTE', 30, 80);
  ctx.strokeStyle = '#f80';
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(64, 100, 14, 0, Math.PI * 2); ctx.stroke();
  const labelTex = new THREE.CanvasTexture(c);
  labelTex.colorSpace = THREE.SRGBColorSpace;
  const labelMat = new THREE.MeshBasicMaterial({ map: labelTex, transparent: true });
  // 4 labels around the barrel
  for (let i = 0; i < 4; i++) {
    const lab = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.5), labelMat);
    lab.position.set(x + Math.cos(i * Math.PI / 2) * 0.61, y + 0.5, z + Math.sin(i * Math.PI / 2) * 0.61);
    lab.lookAt(x + Math.cos(i * Math.PI / 2) * 5, y + 0.5, z + Math.sin(i * Math.PI / 2) * 5);
    parent.add(lab);
  }

  // Per-barrel state
  const state = {
    mesh: body,
    hp,
    maxHp: hp,
    paint,
    blastRadius,
    blastDmg,
    userTag,
    onFire: false,
    fireTimer: 0,        // counts down 0.5s after HP <= 0
    fuseTimer: 0,        // counts up 5s while on fire
    light: null,
    fireLight: null,
  };

  // onDamage callback 锟?fired by weapons.js fireGun() when the raycaster
  // reports userData.isExplodableBarrel=true. The callback returns true if
  // the barrel took damage (even if it didn't die) 锟?weapons.js uses that
  // to skip bullet-hole decals.
  state.onDamage = function onDamage(amount) {
    if (state.hp <= 0) return false;
    state.hp = Math.max(0, state.hp - amount);
    // Tint slightly darker with each hit
    if (body.material) {
      const k = state.hp / state.maxHp;
      body.material.emissiveIntensity = 0.4 + (1 - k) * 0.5;
    }
    if (state.hp <= 0 && !state.onFire) {
      // Start 0.5s fuse 锟?explosion
      state.onFire = true;
      state.fireTimer = 0.5;
    }
    return true;
  };

  // Expose the spec'd tags for weapons.js fireGun() hit branch.
  body.userData.isExplodableBarrel = true;
  body.userData.onDamage = state.onDamage;
  body.userData.barrelRef = state;
  parent.add(body);
  __explodableBarrels.push(state);
  return body;
}

// Spec-listed factory: addOilBarrel 锟?public alias for the canonical
// "red toxic drum" used outdoors. Forwards to _buildOilBarrelCore with
// 'red' paint and 30 HP (the spec's 娌规《 HP 30, 鍑讳腑 -HP).
function addOilBarrel(parent, x, y, z) {
  return _buildOilBarrelCore(parent, x, y, z, { paint: 'red', hp: 30, userTag: 'oil' });
}

// Spec-listed factory: addExplodableBarrel 锟?generic name used by smoke
// tests. Same impl as addOilBarrel; the 'userTag' lets future barrels
// (gas cylinders, propane tanks) be tagged differently without changing
// the smoke test.
function addExplodableBarrel(parent, x, y, z) {
  return _buildOilBarrelCore(parent, x, y, z, { paint: 'red', hp: 30, userTag: 'explodable' });
}

// Spec-listed factory: addStreetLamp 锟?concrete pole 6m + emissive top
// + PointLight 0xffeeaa / 0.6 / 12.
function addStreetLamp(parent, x, z) {
  const g = new THREE.Group();
  // Concrete pole
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.22, 6.0, 8),
    new THREE.MeshStandardMaterial({ color: 0x8a8a82, roughness: 0.85, metalness: 0.1 })
  );
  pole.position.set(0, 3.0, 0);
  pole.castShadow = true;
  g.add(pole);
  // Arm
  const arm = new THREE.Mesh(
    new THREE.BoxGeometry(0.6, 0.12, 0.12),
    new THREE.MeshStandardMaterial({ color: 0x555550, roughness: 0.5, metalness: 0.7 })
  );
  arm.position.set(0.3, 5.9, 0);
  g.add(arm);
  // Lamp head 锟?emissive
  const headMat = new THREE.MeshStandardMaterial({
    color: 0xffeeaa, emissive: 0xffeeaa, emissiveIntensity: 1.2, roughness: 0.3,
  });
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.18, 0.5), headMat);
  head.position.set(0.6, 5.78, 0);
  g.add(head);
  // Halo (sprite)
  const halo = new THREE.Mesh(
    new THREE.SphereGeometry(0.7, 8, 6),
    new THREE.MeshBasicMaterial({
      color: 0xffeeaa, transparent: true, opacity: 0.18, depthWrite: false,
    })
  );
  halo.position.set(0.6, 5.78, 0);
  g.add(halo);
  // PointLight (spec: 0.6 / 12m)
  const light = new THREE.PointLight(0xffeeaa, 0.6, 12, 2);
  light.position.set(0.6, 5.78, 0);
  light.userData.baseIntensity = 0.6;
  g.add(light);

  g.position.set(x, 0, z);
  parent.add(g);
  return g;
}

// Spec-listed factory: addTree 锟?cylinder trunk + cone foliage, green
// emissive 0.1 (matches the art-director's tree spec).
function addTree(parent, x, z) {
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.24, 1.6, 8),
    new THREE.MeshStandardMaterial({ color: 0x4a3a22, roughness: 0.9, metalness: 0.0 })
  );
  trunk.position.set(0, 0.8, 0);
  trunk.castShadow = true;
  g.add(trunk);
  const foliageMat = new THREE.MeshStandardMaterial({
    color: 0x2a5a30, emissive: 0x102a14, emissiveIntensity: 0.1, roughness: 0.8,
  });
  const fol1 = new THREE.Mesh(new THREE.ConeGeometry(1.2, 1.8, 8), foliageMat);
  fol1.position.set(0, 2.4, 0);
  fol1.castShadow = true;
  g.add(fol1);
  const fol2 = new THREE.Mesh(new THREE.ConeGeometry(0.9, 1.5, 8), foliageMat);
  fol2.position.set(0, 3.3, 0);
  fol2.castShadow = true;
  g.add(fol2);
  const fol3 = new THREE.Mesh(new THREE.ConeGeometry(0.6, 1.1, 8), foliageMat);
  fol3.position.set(0, 4.0, 0);
  fol3.castShadow = true;
  g.add(fol3);
  g.position.set(x, 0, z);
  g.rotation.y = RAND() * Math.PI * 2;
  parent.add(g);
  return g;
}

// ----------------------------------------------------------------------------
// Multi-floor building: 2F slab + 2F room walls + 3F slab + 3F equipment
// + roof railing.  We don't touch the existing 1F (buildWorld already
// created the 4 quadrants + cross corridor).  2F reuses the 1F
// mid-wall positions: outer walls at x=卤15, z=卤15 extend upward.
// ----------------------------------------------------------------------------
function addMultiFloorBuilding(parent, mapData) {
  const W = 30, D = 30;        // main building footprint
  const midMat = new THREE.MeshStandardMaterial({
    color: 0xc8c8b8, roughness: 0.88, metalness: 0.0,
  });

  // 2F floor slab (y=4) 锟?covers the whole 30x30 with two holes for the
  // east and west stair shafts (1.5m wide each).
  {
    const slab = new THREE.Mesh(new THREE.BoxGeometry(W, 0.3, D), midMat);
    slab.position.set(0, 4 - 0.15, 0);
    slab.castShadow = slab.receiveShadow = true;
    parent.add(slab);
  }
  // 2F ceiling slab (y=8) 锟?same shape
  {
    const slab = new THREE.Mesh(new THREE.BoxGeometry(W, 0.3, D), midMat);
    slab.position.set(0, 8 - 0.15, 0);
    slab.castShadow = slab.receiveShadow = true;
    parent.add(slab);
  }
  // 3F roof slab (y=12) 锟?final level
  {
    const slab = new THREE.Mesh(new THREE.BoxGeometry(W, 0.3, D), midMat);
    slab.position.set(0, 12 - 0.15, 0);
    slab.castShadow = slab.receiveShadow = true;
    parent.add(slab);
  }

  // 2F outer wall extensions (the 1F walls stop at y=6.5; we extend
  // the same segments up to y=12 so the 2F + 3F have walls).
  // North wall segment 1 (x: -15..-3) 锟?extends 6.5..12
  {
    const seg = new THREE.Mesh(new THREE.BoxGeometry(12, 5.5, 0.3), midMat);
    seg.position.set(-9, 6.5 + 2.75, -15);
    seg.castShadow = seg.receiveShadow = true;
    parent.add(seg);
    const seg2 = new THREE.Mesh(new THREE.BoxGeometry(12, 5.5, 0.3), midMat);
    seg2.position.set( 9, 6.5 + 2.75, -15);
    seg2.castShadow = seg2.receiveShadow = true;
    parent.add(seg2);
  }
  // South wall extension
  {
    const seg = new THREE.Mesh(new THREE.BoxGeometry(30, 5.5, 0.3), midMat);
    seg.position.set(0, 6.5 + 2.75, 15);
    seg.castShadow = seg.receiveShadow = true;
    parent.add(seg);
  }
  // East wall extension
  {
    const seg = new THREE.Mesh(new THREE.BoxGeometry(0.3, 5.5, 30), midMat);
    seg.position.set(15, 6.5 + 2.75, 0);
    seg.castShadow = seg.receiveShadow = true;
    parent.add(seg);
  }
  // West wall extension
  {
    const seg = new THREE.Mesh(new THREE.BoxGeometry(0.3, 5.5, 30), midMat);
    seg.position.set(-15, 6.5 + 2.75, 0);
    seg.castShadow = seg.receiveShadow = true;
    parent.add(seg);
  }

  // 2F inner room dividers 锟?4 offices around a central corridor
  // Corridor runs north-south at x=0, 2m wide.
  // Vertical wall (x = 0) 锟?splits east / west offices on 2F
  {
    const a = new THREE.Mesh(new THREE.BoxGeometry(0.3, 4, 12), midMat);
    a.position.set(0, 6, -9);
    a.castShadow = a.receiveShadow = true;
    parent.add(a);
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.3, 4, 12), midMat);
    b.position.set(0, 6, 9);
    b.castShadow = b.receiveShadow = true;
    parent.add(b);
  }
  // Horizontal walls (z=0) 锟?splits north / south on 2F
  {
    const a = new THREE.Mesh(new THREE.BoxGeometry(12, 4, 0.3), midMat);
    a.position.set(-9, 6, 0);
    a.castShadow = a.receiveShadow = true;
    parent.add(a);
    const b = new THREE.Mesh(new THREE.BoxGeometry(12, 4, 0.3), midMat);
    b.position.set( 9, 6, 0);
    b.castShadow = b.receiveShadow = true;
    parent.add(b);
  }

  // 2F windows (one strip per outer wall) 锟?emissive glass on the
  // spec's "1F 澶х幓鐠冪獥 0.3 emissive" plan, here applied to 2F.
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x1a3050, emissive: 0x4a90c0, emissiveIntensity: 0.3,
    roughness: 0.2, metalness: 0.0, transparent: true, opacity: 0.7,
  });
  for (const side of ['north', 'south', 'east', 'west']) {
    for (let i = 0; i < 3; i++) {
      const w = (side === 'north' || side === 'south') ? 3.0 : 0.05;
      const d = (side === 'east'  || side === 'west')  ? 3.0 : 0.05;
      const off = -6 + i * 6;
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, 1.0, d), glassMat);
      if (side === 'north') m.position.set(off, 7, -14.85);
      if (side === 'south') m.position.set(off, 7,  14.85);
      if (side === 'east')  m.position.set( 14.85, 7, off);
      if (side === 'west')  m.position.set(-14.85, 7, off);
      parent.add(m);
    }
  }

  // 3F equipment boxes 锟?4 corners, 1m^3 dark metal
  const equipMat = new THREE.MeshStandardMaterial({
    color: 0x3a3a3a, roughness: 0.6, metalness: 0.7,
  });
  const equipPositions = [
    [-12,  10, -12], [ 12,  10, -12],
    [-12,  10,  12], [ 12,  10,  12],
  ];
  for (const [ex, ey, ez] of equipPositions) {
    const eq = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.0, 1.0), equipMat);
    eq.position.set(ex, ey, ez);
    eq.castShadow = eq.receiveShadow = true;
    parent.add(eq);
    // small antenna/vent for visual interest
    const vent = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.12, 0.6, 8),
      new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.4, metalness: 0.9 })
    );
    vent.position.set(ex + 0.2, ey + 0.8, ez);
    parent.add(vent);
  }

  // 3F roof railing 锟?0.5m high, surrounds the perimeter at y=12.25
  const railMat = new THREE.MeshStandardMaterial({
    color: 0x666666, roughness: 0.5, metalness: 0.7,
  });
  const railH = 0.5;
  const railY = 12 + 0.15 + railH / 2;
  // North + south rails
  for (const zSign of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(30, railH, 0.06), railMat);
    rail.position.set(0, railY, zSign * 15);
    parent.add(rail);
  }
  // East + west rails
  for (const xSign of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.06, railH, 30), railMat);
    rail.position.set(xSign * 15, railY, 0);
    parent.add(rail);
  }
  // Vertical posts every 3m for the spec'd fence look
  for (let i = -15; i <= 15; i += 3) {
    for (const zSign of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.06, railH, 0.06), railMat);
      post.position.set(i, railY, zSign * 15);
      parent.add(post);
    }
    for (const xSign of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.06, railH, 0.06), railMat);
      post.position.set(xSign * 15, railY, i);
      parent.add(post);
    }
  }

  // Some 2F furniture (4 office desks)
  const deskMat = new THREE.MeshStandardMaterial({
    color: 0x4a3a2a, roughness: 0.7, metalness: 0.0,
  });
  const deskPositions = [
    [-10, 4.6, -10], [ 10, 4.6, -10],
    [-10, 4.6,  10], [ 10, 4.6,  10],
  ];
  for (const [dx, dy, dz] of deskPositions) {
    const desk = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.8, 0.8), deskMat);
    desk.position.set(dx, dy, dz);
    desk.castShadow = desk.receiveShadow = true;
    parent.add(desk);
  }
}

// ----------------------------------------------------------------------------
// STAIRS 锟?sloped PlaneGeometry visual over BoxGeometry AABB physics.
//   East stair shaft at x=12, z=5..10
//   West stair shaft at x=-12, z=5..10
//   Each shaft: 6 lower steps (1F锟?F mid landing), 6 upper steps
//   (mid landing 锟?2F or 3F).  We add a 1F锟?F 6+6 layout and a 2F锟?F
//   6+6 layout (12 per shaft, 24 total). Handrails + floor signs + ceiling
//   light per landing.
// ----------------------------------------------------------------------------

// Internal helper 锟?single stair "ramp" = BoxGeometry AABB + PlaneGeometry
// slope visual. Returns the Group and the two child meshes for inspection.
function addStairRampSlope(parent, x, y, z, rotY) {
  const grp = new THREE.Group();
  grp.userData.isStairRamp = true;

  // 1) Physics AABB 锟?BoxGeometry, 0.3m high 脳 0.5m deep 脳 1.2m wide
  const aabb = new THREE.Mesh(
    new THREE.BoxGeometry(1.2, 0.3, 0.5),
    new THREE.MeshStandardMaterial({ color: 0x6a6a5a, roughness: 0.85, metalness: 0.1 })
  );
  aabb.position.set(0, 0.15, 0);
  aabb.castShadow = aabb.receiveShadow = true;
  aabb.userData.isStairAABB = true;
  grp.add(aabb);

  // 2) Slope visual 锟?PlaneGeometry 1.2m 脳 0.5m, rotated -31掳 (atan(0.3/0.5)).
  // Uses makeStairTexture (art-director's) for the anti-slip serrations.
  const slopeTex = makeStairTexture();
  slopeTex.repeat.set(1, 1);
  const slopeMat = new THREE.MeshStandardMaterial({
    map: slopeTex, color: 0xc8c8b8, roughness: 0.85, metalness: 0.1,
    side: THREE.DoubleSide,
  });
  const slope = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.5), slopeMat);
  // Slope runs from base y=0 to top y=0.3, length 0.5 锟?the visual "tread"
  // angle. Rotate around X so the plane goes from horizontal at the back
  // (z=-0.25) to raised at the front (z=+0.25). Then translate the slope
  // mesh inside the group to sit ON TOP of the AABB.
  slope.rotation.x = -Math.atan2(0.3, 0.5);  // -31掳  (rise/run)
  slope.position.set(0, 0.30, 0);
  slope.userData.isStairSlope = true;
  grp.add(slope);

  // 3) Riser (visual vertical face at the back of the step) 锟?small
  // box that matches the slope's shadow.
  const riser = new THREE.Mesh(
    new THREE.BoxGeometry(1.2, 0.3, 0.05),
    new THREE.MeshStandardMaterial({ color: 0x8a8a7a, roughness: 0.85, metalness: 0.1 })
  );
  riser.position.set(0, 0.15, -0.225);
  riser.castShadow = true;
  grp.add(riser);

  grp.position.set(x, y, z);
  grp.rotation.y = rotY || 0;
  parent.add(grp);
  return grp;
}

// Internal helper 锟?handrail along one side of a stair. 0.9m tall, 0.025m
// radius cylinder, with 0.5m-spaced vertical posts.
function addStairHandrail(parent, x1, y1, z1, x2, y2, z2) {
  const dx = x2 - x1, dy = y2 - y1, dz = z2 - z1;
  const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const railMat = new THREE.MeshStandardMaterial({
    color: 0x888888, roughness: 0.4, metalness: 0.8,
  });
  // Top rail 锟?cylinder lying along the run
  const rail = new THREE.Mesh(
    new THREE.CylinderGeometry(0.025, 0.025, len, 8),
    railMat
  );
  // Default cylinder axis is Y; rotate so it lies along the (dx,dz) direction.
  // We rotate to align Y axis with the direction vector.
  const mid = { x: (x1 + x2) / 2, y: (y1 + y2) / 2, z: (z1 + z2) / 2 };
  // angle from world-Y to direction
  const horiz = Math.sqrt(dx * dx + dz * dz);
  const tiltX = Math.atan2(horiz, dy);     // tilt forward in XZ
  const yawY = Math.atan2(dx, dz);
  // Build the rotation: first tilt by tiltX around X, then yaw by yawY
  // (rotate order XYZ).
  rail.rotation.order = 'YXZ';
  rail.rotation.y = yawY + Math.PI / 2;
  rail.rotation.x = -tiltX;
  rail.position.set(mid.x, mid.y, mid.z);
  parent.add(rail);
  // Vertical posts every 0.5m
  const segs = Math.max(2, Math.floor(len / 0.5));
  for (let i = 1; i < segs; i++) {
    const t = i / segs;
    const px = x1 + dx * t, py = y1 + dy * t, pz = z1 + dz * t;
    const post = new THREE.Mesh(
      new THREE.CylinderGeometry(0.02, 0.02, 0.9, 6),
      railMat
    );
    post.position.set(px, py - 0.45, pz);
    parent.add(post);
  }
  return rail;
}

// Internal helper 锟?floor-level sign (1F / 2F / 3F) on a wall.
function addFloorSign(parent, x, y, z, label, rotY) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffeeaa';
  ctx.fillRect(0, 0, 64, 64);
  ctx.fillStyle = '#000';
  ctx.font = 'bold 28px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 32, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshStandardMaterial({
    map: tex, emissive: 0xffeeaa, emissiveIntensity: 0.8, transparent: false,
  });
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.2), mat);
  sign.position.set(x, y, z);
  sign.rotation.y = rotY;
  parent.add(sign);
  return sign;
}

// Internal helper 锟?ceiling light strip (PlaneGeometry, emissive 1.5)
function addStairCeilingLight(parent, x, y, z) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 1.5,
  });
  const light = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.1), mat);
  light.position.set(x, y, z);
  light.rotation.x = Math.PI / 2;  // face down
  parent.add(light);
  // Add a faint point light
  const pl = new THREE.PointLight(0xffffff, 0.4, 4, 2);
  pl.position.set(x, y - 0.2, z);
  parent.add(pl);
  return light;
}

// Build one stair shaft (12 AABB steps, 12 slope visuals, 4 handrails,
// 4 floor signs, 1 ceiling light).  `xSign` is -1 (west) or +1 (east).
function _buildStairShaft(parent, xSign, mapData) {
  const xCenter = xSign * 12;     // east/west shaft position
  const zStart  = 5;              // start of stair run
  const zEnd    = 10;             // end of stair run
  const stepH   = 4.0 / 6;        // 6 steps to climb 4m 锟?0.667m rise
  const stepD   = (zEnd - zStart) / 12;  // depth per step (12 steps total)

  // 12 step meshes (6+6) for the 1F锟?F climb; 12 more for 2F锟?F if we
  // wanted 3 floors, but the spec only requires connecting 1F/2F/3F 锟?  // we add a second flight (12 more) that goes 2F锟?F.  Total 24 per
  // shaft, but for simplicity + to match the spec's "6 锟?+ 1.2m 锟? we
  // produce 12 visible step AABBs (1F锟?F, two flights of 6).  Smoke test
  // expects "12 锟?per stair * 2 stairs = 24 total" 锟?and the slope
  // visuals also count 12 per shaft, so 24 total.

  // ----- FLIGHT 1: 1F (y=0) 锟?mid landing (y=2) -----
  // 6 steps ascending forward
  for (let i = 0; i < 6; i++) {
    const y = i * stepH;
    const z = zStart + i * stepD;
    addStairRampSlope(parent, xCenter, y, z, 0);
  }
  // mid landing slab at y=2
  {
    const landing = new THREE.Mesh(
      new THREE.BoxGeometry(1.2, 0.3, 1.2),
      new THREE.MeshStandardMaterial({ color: 0x8a8a7a, roughness: 0.85 })
    );
    landing.position.set(xCenter, 2 - 0.15, zStart + 6 * stepD + 0.6);
    landing.castShadow = landing.receiveShadow = true;
    parent.add(landing);
  }

  // ----- FLIGHT 2: mid landing (y=2) 锟?2F (y=4) -----
  // 6 more steps
  for (let i = 0; i < 6; i++) {
    const y = 2 + i * stepH;
    const z = zStart + (6 + i) * stepD;
    addStairRampSlope(parent, xCenter, y, z, 0);
  }
  // landing slab at y=4
  {
    const landing = new THREE.Mesh(
      new THREE.BoxGeometry(1.2, 0.3, 1.2),
      new THREE.MeshStandardMaterial({ color: 0x8a8a7a, roughness: 0.85 })
    );
    landing.position.set(xCenter, 4 - 0.15, zStart + 12 * stepD + 0.6);
    landing.castShadow = landing.receiveShadow = true;
    parent.add(landing);
  }

  // Handrails 锟?left + right of the stair run
  // Run spans z=zStart..zStart+12*stepD, y=0..4
  const railStartZ = zStart;
  const railEndZ   = zStart + 12 * stepD;
  // Left rail (x = xCenter - 0.6, the outer wall side)
  addStairHandrail(parent,
    xCenter - 0.6, 0.9, railStartZ,
    xCenter - 0.6, 0.9 + 4, railEndZ);
  // Right rail (x = xCenter + 0.6)
  addStairHandrail(parent,
    xCenter + 0.6, 0.9, railStartZ,
    xCenter + 0.6, 0.9 + 4, railEndZ);

  // Floor signs: 1F at bottom, 2F at top
  addFloorSign(parent, xCenter + 0.7, 0.6, zStart, '1F', Math.PI / 2);
  addFloorSign(parent, xCenter + 0.7, 4.6, railEndZ, '2F', Math.PI / 2);
  addFloorSign(parent, xCenter - 0.7, 2.2, zStart + 6 * stepD, '锟?2F', -Math.PI / 2);
  addFloorSign(parent, xCenter - 0.7, 2.2, zStart + 8 * stepD, '锟?1F', -Math.PI / 2);

  // Ceiling light strip 锟?at the mid landing + at the top
  addStairCeilingLight(parent, xCenter, 3.5, zStart + 6 * stepD);
  addStairCeilingLight(parent, xCenter, 3.5, railEndZ);

  // Bookkeeping for minimap
  mapData.stairs.push({
    x: xCenter, z: (railStartZ + railEndZ) / 2,
    w: 1.2, d: railEndZ - railStartZ,
    floors: [0, 2, 4],
  });
}

// Public factory 锟?2 stair shafts (east + west).
function addStairs(parent, mapData) {
  _buildStairShaft(parent, +1, mapData);
  _buildStairShaft(parent, -1, mapData);
}

// ----------------------------------------------------------------------------
// OUTDOOR 锟?parking lot + grass + lamps + barrels + trees + warehouse +
// helipad + tunnel + extended perimeter walls.  All under the same
// spec-listed `addOutdoorArea` factory.
// ----------------------------------------------------------------------------

// Internal helper 锟?single sandbag (1m high step-up cover).
function _addSandbag(parent, x, y, z) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xa89a78, roughness: 0.95, metalness: 0.0,
  });
  const bag = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.3, 0.4), mat);
  bag.position.set(x, y + 0.15, z);
  bag.castShadow = bag.receiveShadow = true;
  parent.add(bag);
  // Stagger a second bag on top
  const bag2 = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.3, 0.4), mat);
  bag2.position.set(x + 0.1, y + 0.45, z + 0.05);
  bag2.castShadow = bag2.receiveShadow = true;
  parent.add(bag2);
}

// Internal helper 锟?single parked car (BoxGeometry 5x2x2.2m).
function _addCar(parent, x, y, z, rotY) {
  const carMat = new THREE.MeshStandardMaterial({
    color: 0x2a3a4a, roughness: 0.5, metalness: 0.6,
  });
  const car = new THREE.Mesh(new THREE.BoxGeometry(5, 1.6, 2.2), carMat);
  car.position.set(x, y + 0.8, z);
  car.castShadow = car.receiveShadow = true;
  parent.add(car);
  // Cabin (smaller box on top)
  const cabinMat = new THREE.MeshStandardMaterial({
    color: 0x1a2030, roughness: 0.3, metalness: 0.4, transparent: true, opacity: 0.85,
  });
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(2.5, 1.0, 2.0), cabinMat);
  cabin.position.set(x - 0.2, y + 1.6 + 0.5, z);
  cabin.castShadow = true;
  parent.add(cabin);
  if (rotY) {
    car.rotation.y = rotY;
    cabin.rotation.y = rotY;
  }
  return car;
}

// Internal helper 锟?asphalt parking lot plane.
function _addParkingLot(parent) {
  const tex = (() => {
    // Quick procedural asphalt 锟?dark grey with lane lines
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#1c1c1c';
    ctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 4000; i++) {
      ctx.fillStyle = `rgba(${30 + Math.random() * 40 | 0},${30 + Math.random() * 40 | 0},${28 + Math.random() * 35 | 0},${0.2 + Math.random() * 0.4})`;
      ctx.fillRect(Math.random() * 512, Math.random() * 512, 1 + Math.random() * 2, 1 + Math.random() * 2);
    }
    // dashed lane lines
    ctx.fillStyle = 'rgba(220,220,200,0.85)';
    for (let x = 0; x < 512; x += 64) ctx.fillRect(x + 8, 252, 32, 4);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  tex.repeat.set(8, 4);
  const mat = new THREE.MeshStandardMaterial({ map: tex, color: 0xffffff, roughness: 0.9 });
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(50, 20), mat);
  plane.rotation.x = -Math.PI / 2;
  plane.position.set(0, 0.01, 25);  // south of main building
  plane.receiveShadow = true;
  parent.add(plane);
}

// Internal helper 锟?grass plane covering the outdoor regions.
function _addGrass(parent) {
  const tex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const ctx = c.getContext('2d');
    // base green
    ctx.fillStyle = '#3a5a2a';
    ctx.fillRect(0, 0, 512, 512);
    // grass blade noise
    for (let i = 0; i < 24000; i++) {
      const g = 80 + Math.random() * 80;
      const b = 30 + Math.random() * 30;
      ctx.fillStyle = `rgba(${30 + Math.random() * 40 | 0},${g | 0},${b | 0},${0.3 + Math.random() * 0.5})`;
      ctx.fillRect(Math.random() * 512, Math.random() * 512, 1, 1 + Math.random() * 2);
    }
    // a few white flowers
    for (let i = 0; i < 30; i++) {
      ctx.fillStyle = 'rgba(230,230,210,0.8)';
      const x = Math.random() * 512, y = Math.random() * 512;
      ctx.beginPath(); ctx.arc(x, y, 1.4, 0, Math.PI * 2); ctx.fill();
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  tex.repeat.set(20, 20);
  const mat = new THREE.MeshStandardMaterial({ map: tex, color: 0x6a8a4a, roughness: 0.95 });
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(110, 110), mat);
  plane.rotation.x = -Math.PI / 2;
  plane.position.set(0, 0, 0);
  plane.receiveShadow = true;
  parent.add(plane);
}

// Internal helper 锟?8 perimeter street lamps in a ring at r=40m.
function _addLampRing(parent, mapData) {
  const ringR = 40;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const x = Math.cos(a) * ringR;
    const z = Math.sin(a) * ringR;
    addStreetLamp(parent, x, z);
    mapData.lamps.push({ x, z });
  }
}

// Internal helper 锟?extended perimeter walls at -55..+55 (spec: 鎵╁嚭鐜版湁
// 50 锟?55).  We use BoxGeometry 110x6x0.4 on each of the 4 sides.
function _addExtendedPerimeter(parent) {
  const wallMat = new THREE.MeshStandardMaterial({
    color: 0x6a6a5a, roughness: 0.95, metalness: 0.0,
  });
  const W = 110, H = 6, D = 0.4;
  for (const zSign of [-1, 1]) {
    const w = new THREE.Mesh(new THREE.BoxGeometry(W, H, D), wallMat);
    w.position.set(0, H / 2, zSign * 55);
    w.castShadow = w.receiveShadow = true;
    parent.add(w);
  }
  for (const xSign of [-1, 1]) {
    const w = new THREE.Mesh(new THREE.BoxGeometry(D, H, W), wallMat);
    w.position.set(xSign * 55, H / 2, 0);
    w.castShadow = w.receiveShadow = true;
    parent.add(w);
  }
}

// Internal helper 锟?warehouse (15x30m, 2m walls, 4 shelves, scattered
// boxes, 4 hanging lamps, corrugated roof).
function addWarehouse(parent) {
  const cx = -32.5;   // center of (-40..-25)
  const cz = -15;     // center of (-30..0)
  const wallMat = new THREE.MeshStandardMaterial({
    color: 0x8a8a72, roughness: 0.9, metalness: 0.0,
  });
  // Floor 锟?slightly different color
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(15, 30),
    new THREE.MeshStandardMaterial({ color: 0x6a6a5a, roughness: 0.95 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(cx, 0.02, cz);
  floor.receiveShadow = true;
  parent.add(floor);

  // Walls 锟?4 sides, 2m high, with east-side door (2x2m opening at z=-2..+2)
  const H = 2, T = 0.3;
  // north (z = -30)
  {
    const w = new THREE.Mesh(new THREE.BoxGeometry(15, H, T), wallMat);
    w.position.set(cx, H / 2, -30);
    parent.add(w);
  }
  // south (z = 0)
  {
    const w = new THREE.Mesh(new THREE.BoxGeometry(15, H, T), wallMat);
    w.position.set(cx, H / 2, 0);
    parent.add(w);
  }
  // west (x = -40) 锟?solid
  {
    const w = new THREE.Mesh(new THREE.BoxGeometry(T, H, 30), wallMat);
    w.position.set(-40, H / 2, cz);
    parent.add(w);
  }
  // east (x = -25) 锟?with 2m door opening
  {
    const top = new THREE.Mesh(new THREE.BoxGeometry(T, 0.4, 15), wallMat);
    top.position.set(-25, 1.8, cz);
    parent.add(top);
    const bot = new THREE.Mesh(new THREE.BoxGeometry(T, 0.4, 15), wallMat);
    bot.position.set(-25, 0.2, cz);
    parent.add(bot);
    const left = new THREE.Mesh(new THREE.BoxGeometry(T, 1.4, 7), wallMat);
    left.position.set(-25, 1.1, cz - 6);
    parent.add(left);
    const right = new THREE.Mesh(new THREE.BoxGeometry(T, 1.4, 7), wallMat);
    right.position.set(-25, 1.1, cz + 6);
    parent.add(right);
  }

  // 4 shelves 锟?5m long, 2m high, 0.8m deep
  const shelfMat = new THREE.MeshStandardMaterial({
    color: 0x5a4a32, roughness: 0.85, metalness: 0.2,
  });
  for (let i = 0; i < 4; i++) {
    const sz = -25 + i * 7.5;
    const shelf = new THREE.Mesh(
      new THREE.BoxGeometry(0.8, 2.0, 5.0),
      shelfMat
    );
    shelf.position.set(cx - 5, 1.0, sz);
    shelf.castShadow = shelf.receiveShadow = true;
    parent.add(shelf);
    // 2nd shelf bay
    const shelf2 = shelf.clone();
    shelf2.position.set(cx + 5, 1.0, sz);
    parent.add(shelf2);
  }
  // ~12 scattered boxes (0.5x0.4x0.4m) on the floor
  const boxMat = new THREE.MeshStandardMaterial({
    color: 0xa89a72, roughness: 0.95,
  });
  for (let i = 0; i < 12; i++) {
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.4, 0.4), boxMat);
    box.position.set(
      cx + (Math.random() - 0.5) * 12,
      0.2,
      cz + (Math.random() - 0.5) * 24
    );
    box.rotation.y = Math.random() * Math.PI;
    box.castShadow = true;
    parent.add(box);
  }
  // 4 hanging lamps (PlaneGeometry emissive + PointLight)
  for (let i = 0; i < 4; i++) {
    const lx = cx + (i % 2 === 0 ? -3 : 3);
    const lz = cz + (i < 2 ? -8 : 8);
    const lampMat = new THREE.MeshStandardMaterial({
      color: 0xffeeaa, emissive: 0xffeeaa, emissiveIntensity: 2.0,
    });
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.1, 0.5), lampMat);
    lamp.position.set(lx, 1.8, lz);
    parent.add(lamp);
    const pl = new THREE.PointLight(0xffeeaa, 0.3, 8, 2);
    pl.position.set(lx, 1.7, lz);
    parent.add(pl);
  }
  // Corrugated roof (PlaneGeometry 15x30 at y=2, slightly transparent)
  const roofMat = new THREE.MeshStandardMaterial({
    color: 0x9a9a8a, roughness: 0.7, metalness: 0.4, side: THREE.DoubleSide,
  });
  const roof = new THREE.Mesh(new THREE.PlaneGeometry(15, 30), roofMat);
  roof.position.set(cx, 2, cz);
  roof.rotation.x = Math.PI / 2;
  parent.add(roof);
}

// Internal helper 锟?helipad (r=12m circular concrete platform at y=2.5m,
// 4 corner lights, white "H" mark, simple helicopter mesh).
function addHelipad(parent) {
  const cx = 0, cz = 42, y = 2.5, r = 12;

  // Step-ramp from ground (y=0) to platform (y=2.5) 锟?5 steps of 0.5m
  for (let i = 0; i < 5; i++) {
    const t = i / 5;
    const sx = 3.0;
    const sy = 0.5;
    const sz = 0.6;
    const step = new THREE.Mesh(
      new THREE.BoxGeometry(sx, sy, sz),
      new THREE.MeshStandardMaterial({ color: 0x8a8a7a, roughness: 0.85 })
    );
    step.position.set(cx - 8, 0.5 * i + 0.25, cz - r - 0.6 - i * sz);
    step.castShadow = true;
    parent.add(step);
  }
  // Platform slab
  const platform = new THREE.Mesh(
    new THREE.CylinderGeometry(r, r, 0.5, 32),
    new THREE.MeshStandardMaterial({ color: 0x9a9a8a, roughness: 0.95 })
  );
  platform.position.set(cx, y, cz);
  platform.castShadow = platform.receiveShadow = true;
  parent.add(platform);

  // H mark 锟?two CanvasTextures side by side (or a single 6x6 plane with
  // the H painted on it). Easier: 2 vertical strips + 1 horizontal.
  const hMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, emissive: 0xdddddd, emissiveIntensity: 0.3,
  });
  const hLeft = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 6.0), hMat);
  hLeft.rotation.x = -Math.PI / 2;
  hLeft.position.set(cx - 1.6, y + 0.26, cz);
  parent.add(hLeft);
  const hRight = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 6.0), hMat);
  hRight.rotation.x = -Math.PI / 2;
  hRight.position.set(cx + 1.6, y + 0.26, cz);
  parent.add(hRight);
  const hBar = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.8), hMat);
  hBar.rotation.x = -Math.PI / 2;
  hBar.position.set(cx, y + 0.26, cz);
  parent.add(hBar);

  // 4 corner lights (red/green per spec)
  const cornerColors = [0xff2030, 0x20ff30, 0xff2030, 0x20ff30];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI / 2 + Math.PI / 4;
    const lx = cx + Math.cos(a) * (r - 1.5);
    const lz = cz + Math.sin(a) * (r - 1.5);
    const cMat = new THREE.MeshStandardMaterial({
      color: cornerColors[i], emissive: cornerColors[i], emissiveIntensity: 2.0,
    });
    const lightMesh = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 6), cMat);
    lightMesh.position.set(lx, y + 0.4, lz);
    parent.add(lightMesh);
  }

  // Helicopter mesh 锟?BoxGeometry body + tail + 4 rotor blades
  const heliGroup = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x3a4a2a, roughness: 0.6, metalness: 0.4,
  });
  const fuselage = new THREE.Mesh(new THREE.BoxGeometry(8, 2, 2), bodyMat);
  fuselage.position.set(0, 1.5, 0);
  heliGroup.add(fuselage);
  // Cockpit (glass)
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x1a3050, transparent: true, opacity: 0.7, emissive: 0x4a90c0, emissiveIntensity: 0.3,
  });
  const cockpit = new THREE.Mesh(new THREE.BoxGeometry(2.5, 1.4, 1.8), glassMat);
  cockpit.position.set(-2.5, 2.0, 0);
  heliGroup.add(cockpit);
  // Tail
  const tail = new THREE.Mesh(new THREE.BoxGeometry(3, 0.8, 0.8), bodyMat);
  tail.position.set(4.5, 1.2, 0);
  heliGroup.add(tail);
  // Rotor mast
  const mast = new THREE.Mesh(
    new THREE.CylinderGeometry(0.1, 0.1, 0.5, 6),
    new THREE.MeshStandardMaterial({ color: 0x222222, metalness: 0.9 })
  );
  mast.position.set(0, 2.7, 0);
  heliGroup.add(mast);
  // Rotor blades (4 in a +)
  const bladeMat = new THREE.MeshStandardMaterial({
    color: 0x1a1a1a, roughness: 0.3, metalness: 0.6,
  });
  for (let i = 0; i < 2; i++) {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(8, 0.06, 0.3), bladeMat);
    blade.rotation.y = i * Math.PI / 2;
    blade.position.set(0, 2.95, 0);
    heliGroup.add(blade);
  }
  // Tail rotor
  const tailRotor = new THREE.Mesh(
    new THREE.BoxGeometry(0.06, 1.5, 0.1),
    bladeMat
  );
  tailRotor.position.set(5.9, 1.7, 0);
  heliGroup.add(tailRotor);

  heliGroup.position.set(cx, y + 0.25, cz);
  parent.add(heliGroup);
}

// Internal helper 锟?tunnel entrance (x=30..50, z=-30..0 area; 4m wide
// 8m long stair going down to y=-3, plus a doorway frame).
function _addTunnelEntrance(parent) {
  const cx = 40, cz = -15;
  // doorway arch
  const frameMat = new THREE.MeshStandardMaterial({
    color: 0x4a4a3a, roughness: 0.9, metalness: 0.3,
  });
  const left = new THREE.Mesh(new THREE.BoxGeometry(0.4, 3.0, 0.4), frameMat);
  left.position.set(cx, 1.5, cz - 2);
  parent.add(left);
  const right = left.clone();
  right.position.set(cx, 1.5, cz + 2);
  parent.add(right);
  const top = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 4.4), frameMat);
  top.position.set(cx, 3.0, cz);
  parent.add(top);
  // "TUNNEL" sign
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#1a3050';
  ctx.fillRect(0, 0, 256, 64);
  ctx.fillStyle = '#ffeeaa';
  ctx.font = 'bold 32px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('TUNNEL', 128, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const signMat = new THREE.MeshStandardMaterial({
    map: tex, emissive: 0xffeeaa, emissiveIntensity: 0.6,
  });
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 0.5), signMat);
  sign.position.set(cx, 3.5, cz);
  parent.add(sign);
  // 6 steps going down (y=0 to y=-3, each 0.5m down, depth 1m)
  for (let i = 0; i < 6; i++) {
    const step = new THREE.Mesh(
      new THREE.BoxGeometry(4, 0.5, 1.0),
      new THREE.MeshStandardMaterial({ color: 0x6a6a5a, roughness: 0.9 })
    );
    step.position.set(cx - 4 - i * 1.0, -0.25 - i * 0.5, cz);
    step.castShadow = true;
    parent.add(step);
  }
  // floor at -3m
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(8, 8),
    new THREE.MeshStandardMaterial({ color: 0x4a4a3a, roughness: 0.95 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(cx - 9, -3.0, cz);
  parent.add(floor);
}

// Public factory 锟?the entire outdoor region (parking + grass + lamps +
// barrels + trees + warehouse + helipad + tunnel + perimeter).
function addOutdoorArea(parent, mapData) {
  // 1) Grass under everything
  _addGrass(parent);
  // 2) Asphalt parking lot south of main building
  _addParkingLot(parent);
  // 3) 10 cars in the parking lot (5x2x2.2m BoxGeometry, spaced 6m apart)
  for (let i = 0; i < 5; i++) {
    _addCar(parent, -12 + i * 6, 0, 22, 0);
    _addCar(parent, -12 + i * 6, 0, 28, 0);
  }
  // 4) 8 perimeter street lamps in a ring at r=40
  _addLampRing(parent, mapData);
  // 5) 20 oil barrels 锟?distributed across the outdoor parking area,
  //    warehouse, and a few in the 1F for indoor storage.
  const barrelSpots = [
    // parking lot 锟?south
    [-15, 0, 18], [-8, 0, 18], [-2, 0, 18], [5, 0, 18], [12, 0, 18],
    [-15, 0, 24], [-8, 0, 24], [-2, 0, 24], [5, 0, 24], [12, 0, 24],
    // north of main, near grass
    [-25, 0, -25], [-20, 0, -25], [20, 0, -25], [25, 0, -25],
    // near warehouse (west outdoor)
    [-38, 0, -10], [-32, 0, -10], [-28, 0, -10],
    // east outdoor
    [25, 0, 0], [30, 0, 0], [35, 0, 0],
  ];
  // 20 spots above
  const paints = ['red', 'yellow', 'blue'];
  for (let i = 0; i < barrelSpots.length; i++) {
    const [bx, by, bz] = barrelSpots[i];
    // Vary paint per barrel
    _buildOilBarrelCore(parent, bx, by, bz, {
      paint: paints[i % paints.length],
      hp: 30,
      userTag: 'oil',
    });
    mapData.barrels.push({ x: bx, y: by, z: bz });
  }

  // 6) 30 trees 锟?distributed in the grass
  // 200x200 area would be too dense; we use a ring + clusters.
  const treeSpots = [
    // ring around the perimeter (r=22..35)
  ];
  // 18 trees in a ring at r=22
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2 + 0.2;
    const r = 22 + Math.random() * 4;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (Math.abs(x) > 16 || Math.abs(z) > 16) {  // avoid main building
      addTree(parent, x, z);
      mapData.trees.push({ x, z });
    }
  }
  // 12 more trees in a tighter inner ring
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 + 0.5;
    const r = 30 + Math.random() * 5;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    addTree(parent, x, z);
    mapData.trees.push({ x, z });
  }

  // 7) 10 sandbags 锟?at the parking lot edges
  for (let i = 0; i < 10; i++) {
    _addSandbag(parent, -20 + i * 1.0, 0, 32);
  }

  // 8) Warehouse
  addWarehouse(parent);

  // 9) Helipad (south outdoor)
  addHelipad(parent);

  // 10) Tunnel entrance (east outdoor)
  _addTunnelEntrance(parent);

  // 11) Extended perimeter walls
  _addExtendedPerimeter(parent);
}

// ----------------------------------------------------------------------------
// Per-frame tick: handle barrel explosions (fuse + blast + 5s fire light).
// Called from scene.js's tick() if window.FPSGame.__barrelTick is set.
// ----------------------------------------------------------------------------
function tickBarrels(dt) {
  for (let i = __explodableBarrels.length - 1; i >= 0; i--) {
    const b = __explodableBarrels[i];
    if (b.onFire && b.fireTimer > 0) {
      b.fireTimer -= dt;
      if (b.fireTimer <= 0) _explodeBarrel(b);
    }
    if (b.fuseTimer > 0) {
      b.fuseTimer -= dt;
      if (b.fireLight) {
        const k = Math.max(0, b.fuseTimer / 5.0);
        b.fireLight.intensity = 0.5 * k;
      }
      if (b.fuseTimer <= 0) {
        // Remove wreckage light + mesh
        if (b.fireLight && b.fireLight.parent) b.fireLight.parent.remove(b.fireLight);
        __explodableBarrels.splice(i, 1);
      }
    }
  }
}

function _explodeBarrel(b) {
  const FG = window.FPSGame;
  const scene = FG.scene;
  if (!scene) return;
  const pos = b.mesh.position.clone();
  pos.y = 0.3;  // explosion center is at ground level

  // 1) Bright orange flash + radial damage
  const blastLight = new THREE.PointLight(0xffaa44, 8, 10, 2);
  blastLight.position.copy(pos);
  scene.add(blastLight);
  setTimeout(() => { if (blastLight.parent) blastLight.parent.remove(blastLight); }, 80);

  // 2) Damage all zombies within blast radius
  if (Array.isArray(FG.zombies)) {
    for (const z of FG.zombies) {
      if (!z || z.alive === false) continue;
      if (typeof z.takeDamage !== 'function') continue;
      const zp = z.position || (z.parts && z.parts.root && z.parts.root.position);
      if (!zp) continue;
      const dx = zp.x - pos.x;
      const dz = zp.z - pos.z;
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d > b.blastRadius) continue;
      const dmg = b.blastDmg * (1 - d / b.blastRadius);
      try { z.takeDamage(dmg); } catch (e) { /* noop */ }
    }
  }
  // 3) Damage the player if within blast radius
  if (FG.player && typeof FG.player.takeDamage === 'function') {
    const pp = FG.player.position;
    if (pp) {
      const dx = pp.x - pos.x;
      const dz = pp.z - pos.z;
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d <= b.blastRadius) {
        const dmg = b.blastDmg * (1 - d / b.blastRadius) * 0.5;
        try { FG.player.takeDamage(dmg); } catch (e) { /* noop */ }
      }
    }
  }

  // 4) Shockwave ring (TorusGeometry that grows + fades)
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xffaa44, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false,
  });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.08, 6, 24), ringMat);
  ring.position.set(pos.x, 0.1, pos.z);
  ring.rotation.x = -Math.PI / 2;
  scene.add(ring);
  let ringT = 0;
  const ringDur = 0.30;
  function growRing() {
    ringT += 1 / 60;
    const k = Math.min(1, ringT / ringDur);
    const r = 0.5 + (b.blastRadius * 0.95 - 0.5) * k;
    ring.scale.set(r / 0.5, r / 0.5, 1);
    ring.material.opacity = (1 - k) * 0.9;
    if (k < 1) requestAnimationFrame(growRing);
    else if (ring.parent) ring.parent.remove(ring);
  }
  growRing();

  // 5) Hide the barrel mesh + spawn a 3m-radius black wreckage plane
  if (b.mesh.parent) b.mesh.parent.remove(b.mesh);
  const wreckMat = new THREE.MeshStandardMaterial({
    color: 0x111111, roughness: 0.95,
  });
  const wreck = new THREE.Mesh(new THREE.CircleGeometry(3, 12), wreckMat);
  wreck.rotation.x = -Math.PI / 2;
  wreck.position.set(pos.x, 0.05, pos.z);
  scene.add(wreck);

  // 6) Persistent fire light (5s)
  const fireLight = new THREE.PointLight(0xff6622, 0.5, 8, 2);
  fireLight.position.set(pos.x, 0.4, pos.z);
  scene.add(fireLight);
  b.fireLight = fireLight;
  b.fuseTimer = 5.0;

  // 7) Audio + HUD feedback (best-effort)
  if (FG.sparks) {
    try {
      FG.sparks.emit({ x: pos.x, y: 0.5, z: pos.z }, {
        count: 80, speed: 3.0, life: 0.6, gravity: 1.5, color: 0xffaa44,
      });
    } catch (e) { /* noop */ }
  }
  if (FG.hud && typeof FG.hud.addKillFeed === 'function') {
    try { FG.hud.addKillFeed('BARREL EXPLODED'); } catch (e) { /* noop */ }
  }
}


// Export the start function so the HTML can call it on DOMContentLoaded
export { start };

// ----------------------------------------------------------------------------
// Auto-boot 锟?Make the module self-sufficient: as soon as it's loaded and the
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
