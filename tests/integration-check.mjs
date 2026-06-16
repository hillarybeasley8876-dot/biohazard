// tests/integration-check.mjs
// Static-check the integration:
//  1) All 6 modules parse.
//  2) gamemode.js exports the right call order into FPSGame.update.
//  3) The composer calls each module's update in the spec'd order
//     (player.update → updateAI → weaponsUpdate → hud.update).
//  4) The wave table starts with 1, 3, 5, 8, 12 (per spec).
//  5) The pause / start / fail / win branches exist.
//  6) The WAVE_INTERVAL is 15 and SURVIVAL_SECONDS is 300.
//  7) The index.html loads gamemode.js AFTER hud.js.
//
// Run: node tests/integration-check.mjs
//
// This does NOT need a browser or a real WebGL context.

import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import vm from 'node:vm';

const ROOT = resolve(import.meta.dirname, '..');
const tests = [];
const assert = (cond, msg) => tests.push({ pass: !!cond, msg });

// --- 1) parse all 6 src files (strip ES import/export first since vm.Script is CJS) ---
for (const f of ['scene.js', 'player.js', 'zombie.js', 'weapons.js', 'hud.js', 'gamemode.js']) {
  const p = join(ROOT, 'src', f);
  let src = readFileSync(p, 'utf8');
  // Strip ES module imports AND exports so vm.Script (CJS-style) can parse the body.
  src = src
    .replace(/^\s*import\s+[^;]+;?\s*$/gm, '')
    .replace(/^\s*export\s+[^;]+;?\s*$/gm, '');
  try {
    new vm.Script(src, { filename: p });
    assert(true, `parse ${f}`);
  } catch (e) {
    assert(false, `parse ${f}: ${e.message}`);
  }
}

// --- 2) Read gamemode.js as text and check the composer ordering ---
const gm = readFileSync(join(ROOT, 'src/gamemode.js'), 'utf8');

// Look for the spec'd order in the play-phase branch. The composer block
// starts with the `state.survivalElapsed += dt;` line (the start of the
// actual simulation tick). We slice from there to a fixed window.
const composerIdx = gm.indexOf('state.survivalElapsed += dt;');
assert(composerIdx > 0, 'gamemode.js has the play-phase composer body');
if (composerIdx > 0) {
  const block = gm.slice(composerIdx, composerIdx + 1500);
  const orderChecks = [
    { needle: 'FG.player.update(dt)', label: 'player.update(dt)' },
    { needle: 'FG.updateAI(dt)',      label: 'updateAI(dt)' },
    { needle: 'FG.weaponsUpdate(dt)', label: 'weaponsUpdate(dt)' },
    { needle: 'FG.hud.update()',      label: 'hud.update()' },
  ];
  let lastIdx = -1;
  let lastLabel = '';
  for (const { needle, label } of orderChecks) {
    const idx = block.indexOf(needle);
    assert(idx > lastIdx, `play phase order: ${label} appears after ${lastLabel || 'composer start'}`);
    lastIdx = idx;
    lastLabel = label;
  }
}

// --- 3) wave table progression matches the spec example ---
const expected = [1, 3, 5, 8, 12, 18, 26, 36, 47, 60];
for (let n = 0; n < expected.length; n++) {
  const re = new RegExp(`WAVE_TABLE\\s*=\\s*\\[[^\\]]*\\b${expected[n]}\\b`);
  assert(re.test(gm), `wave ${n + 1} count = ${expected[n]} (in WAVE_TABLE)`);
}

// --- 4) WAVE_INTERVAL = 15, SURVIVAL_SECONDS = 300, PREP_SECONDS = 5 ---
assert(/WAVE_INTERVAL\s*=\s*15\b/.test(gm), 'WAVE_INTERVAL is 15');
assert(/SURVIVAL_SECONDS\s*=\s*5\s*\*\s*60\b/.test(gm), 'SURVIVAL_SECONDS is 5*60 (300)');
assert(/PREP_SECONDS\s*=\s*5\b/.test(gm), 'PREP_SECONDS is 5');

// --- 5) start page / fail / win / pause branches exist ---
assert(/function startGame\b/.test(gm), 'startGame() defined');
assert(/function pauseGame\b/.test(gm), 'pauseGame() defined');
assert(/function resumeGame\b/.test(gm), 'resumeGame() defined');
assert(/function endGame\b/.test(gm), 'endGame() defined');
assert(/YOU DIED|BIO-MODE VICTORY/.test(gm), 'endGame has win/lose titles');
assert(/['"]start-page['"]/.test(gm), 'start page DOM id present');
assert(/['"]start-game-btn['"]/.test(gm), 'start button DOM id present');
assert(/['"]pause-overlay['"]/.test(gm), 'pause overlay DOM id present');

// --- 6) Esc key + PointerLockControls integration ---
assert(/'Escape'/.test(gm), 'Escape key handler');
assert(/controls\.lock\(\)/.test(gm), 'controls.lock() call');
assert(/controls\.unlock\(\)/.test(gm), 'controls.unlock() call');

// --- 7) FPSGame.update override + composer ---
assert(/FG\.update\s*=\s*function/.test(gm), 'FG.update is set by gamemode');
assert(/installComposer/.test(gm), 'installComposer() exists');
assert(/FG\.gamemode\s*=/.test(gm), 'FG.gamemode exposed');

// --- 8) weapons.js exposes FG.weaponsUpdate ---
const wjs = readFileSync(join(ROOT, 'src/weapons.js'), 'utf8');
assert(/FG\.weaponsUpdate\s*=\s*update\b/.test(wjs), 'weapons.js exposes FG.weaponsUpdate');

// --- 9) index.html loads gamemode.js AFTER hud.js ---
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
const hudIdx = html.indexOf('./src/hud.js');
const gmIdx = html.indexOf('./src/gamemode.js');
assert(hudIdx > 0, 'index.html references ./src/hud.js');
assert(gmIdx > 0, 'index.html references ./src/gamemode.js');
assert(gmIdx > hudIdx, 'gamemode.js is loaded AFTER hud.js');

// --- 10) importmap present in index.html ---
assert(/<script type="importmap">/.test(html), 'importmap present in index.html');
assert(/unpkg\.com\/three@0\.160\.0/.test(html), 'three@0.160.0 importmap entry');

// --- 11) all 6 src modules listed in index.html ---
for (const m of ['scene.js', 'player.js', 'zombie.js', 'weapons.js', 'hud.js', 'gamemode.js']) {
  assert(html.includes(`./src/${m}`), `index.html loads ./src/${m}`);
}

// --- 12) Obstacle population ---
assert(/FG\.player\.obstacles/.test(gm), 'gamemode populates player.obstacles from world');
assert(/FG\.zombieObstacles\s*=\s*FG\.player\.obstacles/.test(gm), 'gamemode exposes zombieObstacles');

// --- 13) Wait-for-peer so the composer doesn't install before modules are ready ---
assert(/waitForPeer/.test(gm), 'waitForPeer() ensures peers are ready');

// --- report ---
let pass = 0, fail = 0;
for (const t of tests) {
  if (t.pass) pass++; else { fail++; console.error('  FAIL:', t.msg); }
}
console.log(`\nIntegration check: ${pass} pass, ${fail} fail (${pass + fail} total)`);
if (fail > 0) process.exit(1);
