// src/audio.js
// WebAudio procedural sound module. Exposes window.FPSGame.audio.
//
// All sounds are synthesized at runtime from oscillators and noise buffers
// (no external audio assets). The AudioContext is created lazily on the
// first call to ensure() — callers should call ensure() from a user
// gesture (e.g. the start button's click handler) to avoid browser
// autoplay blocks.
//
// Public API:
//   audio.ensure()                       — create AudioContext if needed
//   audio.setEnabled(bool)               — mute/unmute
//   audio.setMasterVolume(0..1)
//   audio.playShoot(weaponId)            — per-weapon fire sound
//   audio.playHit()                      — zombie hit
//   audio.playZombieDeath()              — zombie death
//   audio.playGrenadeBoom()              — grenade explosion
//   audio.playHurt()                     — player took damage
//   audio.playReload()                   — reload start
//   audio.playEmpty()                    — click with no ammo
//   audio.playPickup()                   — ammo pickup
//   audio.playMultiKill()                — multi-kill announcement
//   audio.playWaveComplete()             — end-of-wave
//   audio.playFootstep('light'|'heavy')  — round-13: footstep / landing thud

(function () {
  'use strict';

  let ctx = null;
  let masterGain = null;
  let noiseBuffer = null;
  let enabled = true;
  let masterVolume = 0.35;

  // Lazy create on first ensure() call.
  function ensure() {
    if (ctx) return ctx;
    try {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return null;
      ctx = new Ctor();
      masterGain = ctx.createGain();
      masterGain.gain.value = masterVolume;
      masterGain.connect(ctx.destination);
      // Pre-build a 1-second white-noise buffer for reuse.
      const len = ctx.sampleRate * 1;
      noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      return ctx;
    } catch (e) {
      console.warn('[audio] AudioContext create failed:', e);
      return null;
    }
  }

  function setEnabled(v) {
    enabled = !!v;
    if (masterGain) masterGain.gain.value = enabled ? masterVolume : 0;
  }
  function setMasterVolume(v) {
    masterVolume = Math.max(0, Math.min(1, +v || 0));
    if (masterGain && enabled) masterGain.gain.value = masterVolume;
  }

  // ------------------------------------------------------------------------
  // Low-level helpers
  // ------------------------------------------------------------------------
  function _envelope(gain, t0, attack, hold, release, peak) {
    gain.gain.cancelScheduledValues(t0);
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(peak, t0 + attack);
    gain.gain.setValueAtTime(peak, t0 + attack + hold);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + hold + release);
  }
  function _osc(freq, type, t0, duration, attack, release, peak) {
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    osc.connect(g);
    g.connect(masterGain);
    _envelope(g, t0, attack, duration, release, peak);
    osc.start(t0);
    osc.stop(t0 + attack + duration + release + 0.05);
  }
  function _noise(t0, duration, freq, attack, release, peak) {
    if (!ctx || !noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = freq;
    filter.Q.value = 1.0;
    const g = ctx.createGain();
    src.connect(filter);
    filter.connect(g);
    g.connect(masterGain);
    _envelope(g, t0, attack, duration, release, peak);
    src.start(t0);
    src.stop(t0 + attack + duration + release + 0.05);
  }

  // ------------------------------------------------------------------------
  // Public sounds
  // ------------------------------------------------------------------------
  function playShoot(weaponId) {
    if (!ensure() || !enabled) return;
    const t = ctx.currentTime;
    switch (weaponId) {
      case 'pistol':   // sharp crack — high square + low noise
        _osc(280, 'square', t, 0.06, 0.001, 0.10, 0.30);
        _noise(t, 0.05, 1800, 0.001, 0.04, 0.25);
        break;
      case 'ak47':     // mid square + filtered noise, more body
        _osc(180, 'square', t, 0.10, 0.001, 0.15, 0.32);
        _noise(t, 0.08, 1200, 0.001, 0.08, 0.30);
        break;
      case 'm4a1':     // slightly higher than AK
        _osc(220, 'square', t, 0.08, 0.001, 0.12, 0.28);
        _noise(t, 0.07, 1500, 0.001, 0.07, 0.28);
        break;
      case 'shotgun':  // big boom — low sine + big noise burst
        _osc(80, 'sine', t, 0.20, 0.001, 0.35, 0.45);
        _noise(t, 0.20, 600, 0.001, 0.30, 0.40);
        break;
      case 'grenade':  // handled by playGrenadeBoom, fallback click
        _osc(120, 'triangle', t, 0.05, 0.001, 0.10, 0.20);
        break;
      case 'knife':    // whoosh — filtered noise sweep
        _noise(t, 0.10, 2400, 0.005, 0.10, 0.30);
        break;
      default:
        _osc(200, 'square', t, 0.05, 0.001, 0.10, 0.25);
    }
  }
  function playHit() {
    if (!ensure() || !enabled) return;
    const t = ctx.currentTime;
    _osc(420, 'triangle', t, 0.05, 0.001, 0.10, 0.28);
    _noise(t, 0.04, 3000, 0.001, 0.05, 0.20);
  }
  function playZombieDeath() {
    if (!ensure() || !enabled) return;
    const t = ctx.currentTime;
    // Descending square, 400→80 over 250ms.
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(400, t);
    osc.frequency.exponentialRampToValueAtTime(80, t + 0.30);
    osc.connect(g);
    g.connect(masterGain);
    _envelope(g, t, 0.001, 0.05, 0.30, 0.30);
    osc.start(t);
    osc.stop(t + 0.40);
  }
  function playGrenadeBoom() {
    if (!ensure() || !enabled) return;
    const t = ctx.currentTime;
    _osc(60, 'sine', t, 0.45, 0.001, 0.50, 0.55);
    _osc(140, 'triangle', t, 0.30, 0.001, 0.40, 0.40);
    _noise(t, 0.40, 400, 0.001, 0.40, 0.45);
  }
  function playHurt() {
    if (!ensure() || !enabled) return;
    const t = ctx.currentTime;
    _osc(180, 'square', t, 0.10, 0.001, 0.18, 0.35);
  }
  function playReload() {
    if (!ensure() || !enabled) return;
    const t = ctx.currentTime;
    _osc(900, 'square', t, 0.04, 0.001, 0.06, 0.25);
    setTimeout(() => {
      if (!ctx || !enabled) return;
      const t2 = ctx.currentTime;
      _osc(1400, 'square', t2, 0.04, 0.001, 0.06, 0.25);
    }, 90);
  }
  function playEmpty() {
    if (!ensure() || !enabled) return;
    const t = ctx.currentTime;
    _osc(800, 'square', t, 0.02, 0.001, 0.04, 0.18);
  }
  function playPickup() {
    if (!ensure() || !enabled) return;
    const t = ctx.currentTime;
    _osc(660, 'sine', t, 0.08, 0.001, 0.10, 0.30);
    setTimeout(() => {
      if (!ctx || !enabled) return;
      const t2 = ctx.currentTime;
      _osc(880, 'sine', t2, 0.08, 0.001, 0.10, 0.30);
    }, 80);
  }
  function playMultiKill() {
    if (!ensure() || !enabled) return;
    const t = ctx.currentTime;
    _osc(880, 'square', t, 0.10, 0.001, 0.12, 0.30);
    setTimeout(() => {
      if (!ctx || !enabled) return;
      const t2 = ctx.currentTime;
      _osc(1320, 'square', t2, 0.10, 0.001, 0.12, 0.30);
    }, 90);
    setTimeout(() => {
      if (!ctx || !enabled) return;
      const t2 = ctx.currentTime;
      _osc(1760, 'square', t2, 0.12, 0.001, 0.15, 0.30);
    }, 180);
  }
  function playWaveComplete() {
    if (!ensure() || !enabled) return;
    const t = ctx.currentTime;
    const notes = [523, 659, 784, 1047];   // C5 E5 G5 C6
    notes.forEach((f, i) => {
      _osc(f, 'triangle', t + i * 0.10, 0.15, 0.001, 0.20, 0.30);
    });
  }

  // round-13 play-loop: footstep / landing thud.
  //   'light' — walking / crouching on a hard floor (soft tap)
  //   'heavy' — sprinting OR landing from a fall (low thud)
  // Both are short noise bursts shaped by a band-pass filter. We do NOT
  // load any samples; everything is synthesized from the white-noise
  // buffer the rest of the module uses. Volume is gated low (0.10-0.18)
  // so footsteps form a subtle ambience, not a constant buzz.
  function playFootstep(kind) {
    if (!ensure() || !enabled) return;
    const t = ctx.currentTime;
    if (kind === 'heavy') {
      // low thud — 80Hz bandpass, longer release
      _noise(t, 0.08, 80, 0.001, 0.18, 0.18);
    } else {
      // light tap — 240Hz bandpass, snappier
      _noise(t, 0.05, 240, 0.001, 0.10, 0.12);
    }
  }

  // ------------------------------------------------------------------------
  // Expose
  // ------------------------------------------------------------------------
  window.FPSGame = window.FPSGame || {};
  window.FPSGame.audio = {
    ensure, setEnabled, setMasterVolume,
    playShoot, playHit, playZombieDeath, playGrenadeBoom,
    playHurt, playReload, playEmpty, playPickup,
    playMultiKill, playWaveComplete, playFootstep,
  };
})();
