// src/gamemode.js
// Bio-mode full level orchestrator for the FPS game.
// Exposes window.FPSGame.gamemode with the start/pause/resume/reset lifecycle
// and the per-frame composer that calls each module's update in the spec'd
// order (player → updateAI → weaponsUpdate → hud).
//
// Bio-mode flow:
//   1) Start page (Start Game button + click-to-lock) — idles the game.
//   2) 5-second prep countdown (no zombies spawn).
//   3) Every 15 seconds of survival, a new wave fires: counts 1, 3, 5, 8, 12,
//      18, 26, 36, ... (triangular-ish growth).
//   4) Zombies spawn from spawn points around the map until the per-wave
//      count is reached (or the live cap of 12 is hit). When a zombie dies it
//      is removed from FPSGame.zombies (the zombie module already handles
//      that via its 'disposed' event).
//   5) Player dies (hp <= 0) → fail screen with kill count + survival time.
//   6) Player survives 5 minutes → victory screen.
//   7) Esc pauses (when pointer-locked) — Resume button re-engages.

import * as THREE from 'three';

const FG = (window.FPSGame = window.FPSGame || {});

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
const SURVIVAL_SECONDS = 5 * 60;   // 5 minutes to win
const PREP_SECONDS = 5;            // 5-second prep countdown
const WAVE_INTERVAL = 15;          // spec: 15s between waves (1st wave at t=15s, 2nd at t=30s, ...)
const SPAWN_CAP = 12;              // live zombie cap
const PLAYER_DEATH_HP = 0.001;     // hp threshold for "dead"

// Wave counts: 1, 3, 5, 8, 12, 18, 26, 36, 47, 60, ... (spec example).
// After wave 10, the count grows by ~30 % per wave so later waves feel
// crushing but finite. Capped at 999 so the engine never spins on a runaway.
const WAVE_TABLE = [1, 3, 5, 8, 12, 18, 26, 36, 47, 60];
function waveCount(waveIndex /* 0-based */) {
  if (waveIndex < 0) return 1;
  if (waveIndex < WAVE_TABLE.length) return WAVE_TABLE[waveIndex];
  // Past the table: 30% growth per wave, floored.
  return Math.min(999, Math.floor(WAVE_TABLE[WAVE_TABLE.length - 1] * Math.pow(1.3, waveIndex - WAVE_TABLE.length + 1)));
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const state = {
  phase: 'menu',          // 'menu' | 'prep' | 'play' | 'fail' | 'win' | 'pause'
  // round-13 play-loop: explicit `paused` boolean on the namespace
  // (FG.paused) so other modules (player.js / weapons.js / zombie.js)
  // can short-circuit their update when the game is paused. Mirrors
  // phase === 'pause' but is exposed as a stable contract; the
  // composer still gates its own update via the phase.
  paused: false,
  prepRemaining: 0,
  survivalElapsed: 0,
  waveIndex: 0,
  waveTimer: 0,           // seconds since last wave fired
  waveActive: 0,          // zombies left to spawn in the current wave
  kills: 0,
  score: 0,
  spawned: 0,
  lastDeathHandled: false,
};

// ---------------------------------------------------------------------------
// Spawn points — round-7 expand-map: 6 positions around the 100x100 map
// (avoid spawn-camping) + 2 backup points inside the main building for
// rare spawn pressure. Every wave picks a random subset of 4-6 points
// (see spawnOneZombie below). The map footprint is 100x100, with the
// origin at center, Z+ forward (north), X+ right (east).
// ---------------------------------------------------------------------------
const SPAWN_POINTS = [
  new THREE.Vector3(-29, 0, -10),   // west wing (lab) — west
  new THREE.Vector3( 28, 0,  10),   // east wing (warehouse) — east
  new THREE.Vector3(  0, 0, -44),   // north corridor — north
  new THREE.Vector3(  0, 0,  40),   // south wall (just outside main) — south
  new THREE.Vector3(  9, 0,  -9),   // main building NE stairs — center-north
  new THREE.Vector3( -9, 0,   9),   // main building SW server — center-south
];

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

// Wait for the four peer modules to have populated window.FPSGame.
// All four run their auto-init from a DOMContentLoaded handler; module scripts
// in <head>/body run in order, so by the time this module is evaluated those
// handlers may not have run yet. We use a setTimeout(0) + retry pattern.
function waitForPeer(maxMs = 5000) {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + maxMs;
    (function check() {
      if (FG.player && FG.updateAI && FG.weaponsUpdate && FG.hud && FG.scene) {
        return resolve();
      }
      if (Date.now() > deadline) {
        return reject(new Error('peer modules never populated (player/updateAI/weaponsUpdate/hud/scene)'));
      }
      setTimeout(check, 30);
    })();
  });
}

function resetGame() {
  state.phase = 'menu';
  state.paused = false;
  state.prepRemaining = 0;
  state.survivalElapsed = 0;
  state.waveIndex = 0;
  state.waveTimer = 0;
  state.waveActive = 0;
  state.kills = 0;
  state.score = 0;
  state.spawned = 0;
  state.lastDeathHandled = false;
  state._prepWaveLabeled = false;
  // Reset HUD's internal counter so a second playthrough shows "0" kills.
  if (FG.hud && typeof FG.hud.resetCounters === 'function') {
    FG.hud.resetCounters();
  }
  if (FG.hud && typeof FG.hud.resetStats === 'function') {
    FG.hud.resetStats();
  }
  if (FG.hud && FG.hud._stats) {
    FG.hud._stats.kills = 0;
    FG.hud._stats.timeSurvived = 0;
  }
  // Wipe any live zombies from a previous run.
  if (Array.isArray(FG.zombies)) {
    for (const z of FG.zombies.slice()) {
      try { z.dispose && z.dispose(); } catch (e) { /* noop */ }
    }
    FG.zombies.length = 0;
  }
  // Reset player HP.
  if (FG.player && typeof FG.player.hp === 'number') {
    FG.player.hp = FG.player.maxHp || 100;
    FG.player.alive = true;
  }
  // Populate player obstacle list from the world so AABB collision works
  // (player.js ships an empty obstacles array — the scene-rendering task
  // was responsible for this, but never wired it).
  if (FG.player && Array.isArray(FG.player.obstacles) && FG.world) {
    if (FG.player.obstacles.length === 0) {
      const meshes = [];
      FG.world.traverse((o) => {
        if (o && o.isMesh && o.geometry) meshes.push(o);
      });
      FG.player.obstacles.push(...meshes);
    }
  }
}

function startGame() {
  resetGame();
  state.phase = 'prep';
  state.prepRemaining = PREP_SECONDS;
  // Hide the start page immediately so the user can see the world.
  hideMenu();
  hideOverlay('result-overlay');
  // Make sure the HUD shows the right weapon before prep starts.
  if (typeof FG.updateHUD === 'function') FG.updateHUD();
  // Show a brief "Round starting..." indicator via the HUD.
  if (FG.hud && typeof FG.hud.addKillFeed === 'function') {
    FG.hud.addKillFeed('ROUND START — 5s prep');
  }
  if (FG.hud && typeof FG.hud.update === 'function') {
    FG.hud.update();
  }
  // Pull the PointerLockControls pointer-lock into action. This must be
  // called from within a user-gesture handler (the click that triggered
  // startGame) for the browser to grant lock.
  if (FG.controls && typeof FG.controls.lock === 'function') {
    try { FG.controls.lock(); } catch (e) { /* user may need to click again */ }
  }
}

function endGame(victory) {
  state.phase = victory ? 'win' : 'fail';
  state.paused = false;        // game over isn't "paused" — it's terminal
  const seconds = Math.floor(state.survivalElapsed);
  const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
  const ss = String(seconds % 60).padStart(2, '0');
  const sub = `Survived ${mm}:${ss} · Kills ${state.kills} · Score ${state.score}`;
  // round-13 play-loop: use the dedicated victory overlay on win so
  // it has the green border + "任务完成" copy; the death overlay
  // (showOverlay) keeps the red "任务失败" styling.
  if (victory && FG.hud && typeof FG.hud.showVictory === 'function') {
    FG.hud.showVictory(sub);
  } else if (FG.hud && typeof FG.hud.showOverlay === 'function') {
    FG.hud.showOverlay(victory ? 'BIO-MODE VICTORY' : 'YOU DIED', sub);
  }
  // Sync HUD stats for the overlay subtext (in case showOverlay is
  // bypassed and the player.js death path runs first).
  if (FG.hud && FG.hud._stats) {
    FG.hud._stats.kills = state.kills;
    FG.hud._stats.timeSurvived = state.survivalElapsed;
  }
  // Release pointer-lock so the user can click the restart button.
  if (FG.controls && typeof FG.controls.unlock === 'function') {
    try { FG.controls.unlock(); } catch (e) { /* noop */ }
  }
}

function pauseGame() {
  if (state.phase !== 'prep' && state.phase !== 'play') return;
  state.phase = 'pause';
  state.paused = true;          // round-13: expose the pause flag
  ensurePauseOverlay();
  showOverlay('pause-overlay');
  if (FG.controls && typeof FG.controls.unlock === 'function') {
    try { FG.controls.unlock(); } catch (e) { /* noop */ }
  }
}

function resumeGame() {
  if (state.phase !== 'pause') return;
  state.phase = 'play';
  state.paused = false;
  hideOverlay('pause-overlay');
  if (FG.controls && typeof FG.controls.lock === 'function') {
    try { FG.controls.lock(); } catch (e) { /* user may need to click first */ }
  }
}

function ensurePauseOverlay() {
  if (document.getElementById('pause-overlay')) return;
  const div = document.createElement('div');
  div.id = 'pause-overlay';
  div.style.cssText = 'display:none; position:fixed; inset:0; z-index:9500; align-items:center; justify-content:center; background:rgba(0,0,0,0.7); color:#cfe7c6; font-family:Consolas,monospace; flex-direction:column; gap:14px;';
  div.innerHTML = `
    <div style="font-size:38px; font-weight:bold; letter-spacing:5px; color:#b7ffb0; text-shadow:0 0 10px rgba(0,200,80,0.5);">PAUSED</div>
    <div style="font-size:14px; color:#a8c4a8;">Press Esc or click Resume to continue</div>
    <button id="pause-resume-btn" type="button" style="font:600 16px Consolas,monospace; letter-spacing:3px; padding:10px 28px; background:linear-gradient(180deg,#1f5b1f,#0d2b0d); color:#d6ffd6; border:1px solid rgba(120,180,120,0.6); border-radius:4px; cursor:pointer; margin-top:6px;">RESUME</button>
    <button id="pause-quit-btn" type="button" style="font:600 13px Consolas,monospace; letter-spacing:2px; padding:6px 18px; background:transparent; color:#88a688; border:1px solid rgba(120,180,120,0.3); border-radius:4px; cursor:pointer;">QUIT TO MENU</button>
  `;
  document.body.appendChild(div);
  div.querySelector('#pause-resume-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    resumeGame();
  });
  div.querySelector('#pause-quit-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    // Quit = stop simulation + go back to start page.
    state.phase = 'menu';
    hideOverlay('pause-overlay');
    // Wipe any zombies.
    if (Array.isArray(FG.zombies)) {
      for (const z of FG.zombies.slice()) {
        try { z.dispose && z.dispose(); } catch (err) { /* noop */ }
      }
      FG.zombies.length = 0;
    }
    showMenu();
  });
}

function showOverlay(id) {
  const el = document.getElementById(id);
  if (el) el.style.display = 'flex';
}

// ---------------------------------------------------------------------------
// Spawning
// ---------------------------------------------------------------------------
function spawnOneZombie() {
  if (!FG.spawnZombieAt) return false;
  if (state.waveActive <= 0) return false;
  if (FG.zombies && FG.zombies.length >= SPAWN_CAP) return false;
  // round-7 expand-map: pick from this wave's chosen 4-6 spawn points
  // (state.waveSpawnPoints) so spawning pressure comes from the right
  // direction. Falls back to the full SPAWN_POINTS pool if a wave hasn't
  // fired yet (during prep) or if waveSpawnPoints was somehow cleared.
  const pool = (state.waveSpawnPoints && state.waveSpawnPoints.length)
    ? state.waveSpawnPoints
    : SPAWN_POINTS;
  const p = pool[Math.floor(Math.random() * pool.length)];
  // Don't spawn right on top of the player (within 5 m horizontal — bumped
  // from 3m because rooms are now 2x bigger and the 5m radius avoids
  // unfair in-your-face spawns).
  if (FG.player && FG.player.position) {
    const dx = p.x - FG.player.position.x;
    const dz = p.z - FG.player.position.z;
    if (Math.hypot(dx, dz) < 5) {
      // pick a different spawn point from the same wave pool
      let tries = 4;
      while (tries-- > 0) {
        const q = pool[Math.floor(Math.random() * pool.length)];
        const qdx = q.x - FG.player.position.x;
        const qdz = q.z - FG.player.position.z;
        if (Math.hypot(qdx, qdz) >= 5) {
          const z = FG.spawnZombieAt(q, Math.random() < 0.4 ? 'runner' : 'normal');
          if (z) { state.waveActive--; state.spawned++; return true; }
          return false;
        }
      }
    }
  }
  const z = FG.spawnZombieAt(p, Math.random() < 0.4 ? 'runner' : 'normal');
  if (z) { state.waveActive--; state.spawned++; return true; }
  return false;
}

function fireWave() {
  state.waveIndex++;
  const target = waveCount(state.waveIndex - 1);
  state.waveActive = target;
  // round-7 expand-map: each wave picks a random 4-6 subset of the 6 spawn
  // points. Persisted in state.waveSpawnPoints so drip-feed uses the same
  // set for this wave (avoids abrupt swapping mid-wave).
  const N = 4 + Math.floor(Math.random() * 3); // 4..6
  const pool = SPAWN_POINTS.slice();
  // Fisher-Yates shuffle then take N.
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  state.waveSpawnPoints = pool.slice(0, N);
  if (FG.hud && typeof FG.hud.addKillFeed === 'function') {
    FG.hud.addKillFeed(`WAVE ${state.waveIndex} — ${target} zombies · ${N} spawn points`);
  }
  // Spawn a burst up front (subject to cap).
  for (let i = 0; i < Math.min(target, 3); i++) {
    spawnOneZombie();
  }
}

// ---------------------------------------------------------------------------
// HUD wiring: hook into the zombie's 'death' event so we count kills.
// We do this by subscribing to each new zombie's 'death' event when it is
// spawned. The zombie module's spawnZombieAt creates the zombie and pushes
// it onto FG.zombies; we wrap that call to attach a death listener.
// ---------------------------------------------------------------------------
function wireHudCounters() {
  // Subscribe to player damage (one-time).
  if (FG.player && typeof FG.player.on === 'function' && !FG._gmPlayerHooked) {
    FG._gmPlayerHooked = true;
    FG.player.on('damage', (e) => {
      if (FG.hud && typeof FG.hud.showDamageFlash === 'function') {
        const dmg = (e && typeof e.amount === 'number') ? e.amount : 1;
        FG.hud.showDamageFlash(dmg);
      }
    });
    FG.player.on('death', () => {
      state.lastDeathHandled = false;
    });
  }
  // Subscribe to new zombies' death events. New zombies appear via
  // FG.spawnZombieAt; we wrap it once. We also subscribe defensively to any
  // zombies already in the list (covers reset+respawn edge cases).
  //
  // Note: weapons.js's onZombieKilled() ALSO subscribes to the death event
  // and updates the HUD kill counter / addKillFeed. To avoid double-
  // incrementing the HUD's per-frame `kills` counter (which would show
  // "2" per kill), we ONLY track our own gameplay stats here (state.kills,
  // state.score) and let weapons.js own the HUD kill-counter update.
  if (FG.spawnZombieAt && !FG._gmSpawnWrapped) {
    FG._gmSpawnWrapped = true;
    const original = FG.spawnZombieAt;
    FG.spawnZombieAt = function (pos, type) {
      const z = original(pos, type);
      if (z && typeof z.on === 'function') {
        z.on('death', () => {
          state.kills++;
          state.score += 20;
          // Push the authoritative count to HUD's _stats so the death
          // overlay subtext ("Survived mm:ss · Kills N · Score M") reads
          // the right number. The HUD's own onZombieKilled keeps its
          // own top-left counter in sync via the weapons.js path.
          if (FG.hud && FG.hud._stats) {
            FG.hud._stats.kills = state.kills;
          }
        });
      }
      return z;
    };
  }
  // Subscribe to any zombies already in the list (covers initial spawns and
  // resets where the spawn wrapper is installed after the zombies were
  // already in the array).
  if (FG.zombies && Array.isArray(FG.zombies)) {
    for (const z of FG.zombies) {
      if (z && typeof z.on === 'function' && !z._gmDeathHooked) {
        z._gmDeathHooked = true;
        z.on('death', () => {
          state.kills++;
          state.score += 20;
          if (FG.hud && FG.hud._stats) {
            FG.hud._stats.kills = state.kills;
          }
        });
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Per-frame composer — the spec'd order.
// This is what scene.js's rAF loop calls. The composer short-circuits
// pre-game phases (menu / pause) so no simulation ticks run during them.
// ---------------------------------------------------------------------------
function update(dt) {
  // The composer is called every frame from scene.js's tick. We forward to
  // the per-module updates in the spec'd order. Phases gate simulation.
  // round-13 play-loop: respect the explicit paused flag (mirrors
  // phase === 'pause' but is exposed as a stable contract for tests
  // and other modules). When paused, the composer returns early so
  // the player / zombie / weapons / hud updates all skip this frame.
  if (state.paused || state.phase === 'menu' || state.phase === 'pause') {
    return; // no simulation
  }
  if (state.phase === 'fail' || state.phase === 'win') {
    // Still tick the weapons cooldown so the last reload finishes, but skip
    // player movement / zombie AI to keep the corpse settled.
    if (FG.weaponsUpdate) FG.weaponsUpdate(dt);
    return;
  }

  // ---- prep phase ----
  if (state.phase === 'prep') {
    state.prepRemaining = Math.max(0, state.prepRemaining - dt);
    if (state.prepRemaining <= 0) {
      state.phase = 'play';
      state.waveTimer = 0;       // first wave fires immediately
      state.waveActive = 0;
    }
    // Show the prep countdown on the timer box (e.g. "⏱ 5") and a wave
    // header "生化模式 · 准备中" so the player knows the round hasn't
    // started yet.
    if (FG.hud && typeof FG.hud.setTimer === 'function') {
      FG.hud.setTimer(SURVIVAL_SECONDS);
    }
    if (FG.hud && typeof FG.hud.setWave === 'function' && state._prepWaveLabeled !== true) {
      FG.hud.setWave(`准备中 ${Math.ceil(state.prepRemaining)}s`);
      state._prepWaveLabeled = true;
    }
    // During prep we still let the player breathe (camera look + bob),
    // but no zombies. We run player.update and hud.update so the crosshair
    // feels alive.
    if (FG.player && typeof FG.player.update === 'function') FG.player.update(dt);
    if (FG.updateAI) FG.updateAI(dt);
    if (FG.weaponsUpdate) FG.weaponsUpdate(dt);
    if (FG.hud && typeof FG.hud.update === 'function') FG.hud.update();
    return;
  }

  // ---- play phase ----
  state.survivalElapsed += dt;
  // round-6 P0-1: update HUD countdown timer
  if (FG.hud && typeof FG.hud.setTimer === 'function') {
    const remaining = Math.max(0, SURVIVAL_SECONDS - state.survivalElapsed);
    FG.hud.setTimer(remaining);
  }
  // Sync gameplay elapsed time to HUD's stats for the death overlay subtext.
  if (FG.hud && FG.hud._stats) {
    FG.hud._stats.timeSurvived = state.survivalElapsed;
  }

  // 1) player first (movement + click-to-fire via 'fire' event in player.js)
  if (FG.player && typeof FG.player.update === 'function') FG.player.update(dt);
  // 2) zombie AI
  if (FG.updateAI) FG.updateAI(dt);
  // 3) weapons tick (cooldown, tracers, projectiles, swing anim)
  if (FG.weaponsUpdate) FG.weaponsUpdate(dt);
  // 4) HUD
  if (FG.hud && typeof FG.hud.update === 'function') FG.hud.update();

  // ---- gamemode side effects ----
  wireHudCounters();

  // Spawn queued zombies for the current wave.
  if (state.waveActive > 0) {
    // Drip-feed: at most one spawn per 0.5s of game time, but allow a burst
    // at the start (the first 3 spawns are burst-spawned in fireWave()).
    state.spawnDripTimer = (state.spawnDripTimer || 0) + dt;
    if (state.spawnDripTimer >= 0.5) {
      state.spawnDripTimer = 0;
      spawnOneZombie();
    }
  }

  // Schedule next wave. waveIndex is the count of waves that have already
  // fired. First wave fires at survivalElapsed == WAVE_INTERVAL (= 15 s).
  // Subsequent waves fire every WAVE_INTERVAL seconds.
  if (state.waveIndex === 0) {
    if (state.survivalElapsed >= WAVE_INTERVAL) fireWave();
  } else {
    const tSinceLast = state.survivalElapsed - (state.waveIndex * WAVE_INTERVAL);
    if (tSinceLast >= WAVE_INTERVAL) fireWave();
  }

  // Victory check.
  if (state.survivalElapsed >= SURVIVAL_SECONDS) {
    endGame(true);
    return;
  }

  // Player death check.
  if (FG.player && FG.player.alive === false && !state.lastDeathHandled) {
    state.lastDeathHandled = true;
    endGame(false);
    return;
  }
  if (FG.player && typeof FG.player.hp === 'number' && FG.player.hp <= PLAYER_DEATH_HP && !state.lastDeathHandled) {
    state.lastDeathHandled = true;
    if (typeof FG.player.alive !== 'undefined') FG.player.alive = false;
    endGame(false);
    return;
  }
}

// ---------------------------------------------------------------------------
// Start page (DOM overlay)
// ---------------------------------------------------------------------------
function ensureStartPage() {
  if (document.getElementById('start-page')) return;
  const root = document.body;
  const div = document.createElement('div');
  div.id = 'start-page';
  div.innerHTML = `
    <div class="start-card">
      <h1>BIO-LAB · CONTAINMENT BREACH</h1>
      <p class="start-tag">A wave-survival FPS. Survive 5 minutes. The lab is no longer safe.</p>
      <div class="start-binds">
        <div><kbd>WASD</kbd> Move</div>
        <div><kbd>Shift</kbd> Sprint · <kbd>Ctrl</kbd> Crouch · <kbd>Space</kbd> Jump</div>
        <div><kbd>Mouse</kbd> Aim · <kbd>L-Click</kbd> Fire</div>
        <div><kbd>1</kbd>–<kbd>6</kbd> Switch weapon · <kbd>R</kbd> Reload · <kbd>Q</kbd> Previous · <kbd>V</kbd> Knife · <kbd>G</kbd> Grenade</div>
        <div><kbd>Esc</kbd> Pause</div>
      </div>
      <button id="start-game-btn" type="button">START GAME</button>
      <p class="start-hint">Clicking Start will lock your cursor. Press Esc any time to release.</p>
    </div>`;
  // Inline styles to keep this self-contained.
  const style = document.createElement('style');
  style.textContent = `
    #start-page {
      position: fixed; inset: 0; z-index: 10000;
      display: flex; align-items: center; justify-content: center;
      background: radial-gradient(circle at 50% 40%, rgba(20,40,20,0.7), rgba(0,0,0,0.96));
      color: #cfe7c6; font-family: Consolas, "Courier New", monospace;
      cursor: pointer; user-select: none;
    }
    #start-page .start-card {
      pointer-events: none; text-align: center;
      padding: 28px 38px; max-width: 560px;
      border: 1px solid rgba(120,180,120,0.4);
      background: rgba(0,0,0,0.55);
      box-shadow: 0 0 30px rgba(0,80,0,0.5) inset;
    }
    #start-page h1 {
      margin: 0 0 10px; font-size: 30px; letter-spacing: 5px;
      color: #b7ffb0; text-shadow: 0 0 10px rgba(0,200,80,0.6);
    }
    #start-page .start-tag { margin: 6px 0 18px; color: #cfe7c6; }
    #start-page .start-binds {
      display: grid; grid-template-columns: 1fr 1fr; gap: 6px 18px;
      margin: 12px 0 20px; text-align: left; font-size: 13px; color: #a8c4a8;
    }
    #start-page .start-binds kbd {
      display: inline-block; min-width: 18px; padding: 1px 6px;
      background: rgba(120,180,120,0.15); border: 1px solid rgba(120,180,120,0.4);
      border-radius: 3px; font-family: inherit; color: #d0ffd0; margin-right: 4px;
    }
    #start-page #start-game-btn {
      pointer-events: auto;
      font: 600 18px Consolas, monospace; letter-spacing: 4px;
      padding: 12px 32px; margin-top: 6px;
      background: linear-gradient(180deg, #1f5b1f, #0d2b0d);
      color: #d6ffd6; border: 1px solid rgba(120,180,120,0.6);
      border-radius: 4px; cursor: pointer;
      box-shadow: 0 0 18px rgba(0,150,40,0.4);
    }
    #start-page #start-game-btn:hover {
      background: linear-gradient(180deg, #2a7a2a, #113511);
      box-shadow: 0 0 26px rgba(0,200,60,0.6);
    }
    #start-page .start-hint { margin-top: 12px; font-size: 12px; color: #7e9c7e; }
  `;
  document.head.appendChild(style);
  root.appendChild(div);
  div.addEventListener('click', (e) => {
    if (e.target && e.target.id === 'start-game-btn') return; // button handles itself
    // Click anywhere on the page (except the button) also starts.
    startGame();
  });
  const btn = div.querySelector('#start-game-btn');
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    startGame();
  });
}

function hideMenu() {
  const el = document.getElementById('start-page');
  if (el) el.style.display = 'none';
}

function showMenu() {
  const el = document.getElementById('start-page');
  if (el) el.style.display = 'flex';
}

function hideOverlay(id) {
  const el = document.getElementById(id);
  if (el) el.style.display = 'none';
}

// ---------------------------------------------------------------------------
// Esc-to-pause + restart hotkey
// ---------------------------------------------------------------------------
function attachGlobalKeys() {
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.code === 'Escape') {
      if (state.phase === 'play' || state.phase === 'prep') {
        pauseGame();
        e.preventDefault();
      } else if (state.phase === 'pause') {
        resumeGame();
        e.preventDefault();
      }
    } else if (e.code === 'KeyR' && (state.phase === 'fail' || state.phase === 'win')) {
      // R = restart from end screen.
      // Reload to guarantee a clean state (zombie AI + spawner can be reset
      // but player position is the cleanest via reload).
      location.reload();
    } else if (e.code === 'Enter' && state.phase === 'menu') {
      startGame();
    }
  });
  // When the user releases the pointer-lock (presses Esc), if the game was
  // running we show a pause overlay.
  if (FG.controls && typeof FG.controls.addEventListener === 'function') {
    FG.controls.addEventListener('unlock', () => {
      if (state.phase === 'play' || state.phase === 'prep') {
        pauseGame();
      }
    });
    FG.controls.addEventListener('lock', () => {
      if (state.phase === 'pause') {
        // user clicked back into the canvas — keep paused, show hint
      }
    });
  }
}

// ---------------------------------------------------------------------------
// Install the composer. This overrides whatever FPSGame.update the peer
// modules set up. It runs in spec order, so wrap-chain bugs in the modules
// don't matter.
// ---------------------------------------------------------------------------
function installComposer() {
  FG.update = function (dt) { update(dt); };
  // round-13 play-loop: expose `paused` directly on the global
  // namespace (FG.paused) so other modules — and tests — can read it
  // without going through the gamemode wrapper.
  Object.defineProperty(FG, 'paused', {
    get() { return state.paused; },
    set(v) { state.paused = !!v; },
    configurable: true,
  });
  FG.gamemode = {
    start: startGame,
    pause: pauseGame,
    resume: resumeGame,
    reset: resetGame,
    getState: () => ({
      phase: state.phase,
      paused: state.paused,        // round-13
      survivalElapsed: state.survivalElapsed,
      waveIndex: state.waveIndex,
      kills: state.kills,
      score: state.score,
      spawned: state.spawned,
      waveTable: WAVE_TABLE.slice(),
    }),
  };
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
async function boot() {
  try {
    await waitForPeer(8000);
  } catch (e) {
    console.error('[gamemode.js] peer modules never ready:', e);
    return;
  }
  // round-14 plan-2: wire up the minimap. scene.js exposes FG.mapData
  // (the round-14 spec'd minimap data source). hud.js exposes setMinimap
  // and tickMinimap on FG.hud. We pass mapData once; the tick is driven
  // by hud.js itself (it knows the canvas + camera refs). This avoids
  // putting a per-frame minimap call into the composer.
  if (FG.hud && typeof FG.hud.setMinimap === 'function' && FG.mapData) {
    try { FG.hud.setMinimap(FG.mapData); } catch (e) { /* noop */ }
  }
  // Populate the player obstacle list from the world group so AABB
  // collision against walls/crates/barrels works.
  if (FG.player && Array.isArray(FG.player.obstacles) && FG.world) {
    if (FG.player.obstacles.length === 0) {
      const meshes = [];
      FG.world.traverse((o) => {
        if (o && o.isMesh && o.geometry) meshes.push(o);
      });
      FG.player.obstacles.push(...meshes);
    }
  }
  // Also expose the obstacle list to the zombie module for LOS raycasts.
  if (FG.player && Array.isArray(FG.player.obstacles) && !FG.zombieObstacles) {
    FG.zombieObstacles = FG.player.obstacles;
  }
  // Wire keyboard + pointer-lock listeners.
  attachGlobalKeys();
  // Install the composer — this is the spec'd "main loop calls FPSGame.update(dt)".
  installComposer();
  // Show the start page (game is idle until the user clicks Start).
  ensureStartPage();
  // Expose a self-test helper for integration verification.
  FG.gamemodeTest = {
    waveCount, WAVE_TABLE,
    isReady: () => state.phase !== 'menu',
  };
  console.info('[gamemode.js] ready — bio-mode online');
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => setTimeout(boot, 0));
} else {
  // Module scripts run after parsing; the other modules' DOMContentLoaded
  // listeners may already be queued. setTimeout(0) defers until they run.
  setTimeout(boot, 0);
}
