// src/hud.js
// Pure DOM/CSS HUD layered on top of the WebGL canvas. Style reference: CF.
//
// Public API (registered to window.FPSGame.hud):
//   init()                    : build DOM
//   update()                  : refresh HP/ammo/weapon/killFeed/damageFlash/crosshair
//   tick(dt, weaponState)     : weapons.js calls this every frame
//   onShotFired(weapon)       : hit feedback hooks
//   onZombieHit(z, p, dmg)    : hit marker
//   onZombieKilled(z, p)      : kill flash + score
//   addKillFeed(text, p?)     : "KILL +20" rolling text
//   onReloadStart(weapon)     : start reload progress bar
//   onReloadComplete(weapon)  : clear reload progress
//   onWeaponSwitch(weapon)    : flash weapon name
//   showDamageFlash()         : red vignette flash (also called by player.takeDamage)
//
// Damage flash can also be triggered by the player module via
//   window.FPSGame.hud.showDamageFlash(amount)

(function () {
  const FG = (window.FPSGame = window.FPSGame || {});

  // DOM references — created lazily by init().
  let el = {};
  let kills = 0;
  let score = 0;
  let lastHitTime = 0;
  const hitMarkers = []; // 3D-projected hit dots

  // round-14 physics: pickup-prompt hint API. setPickupHint(text, kind)
  // flashes the #fps-pickup-hint banner for 0.6s; clearPickupHint()
  // hides it. The DOM ref + visibility are owned by init() — these
  // module-level functions read the init()-populated `el` object.
  // We declare the functions here at IIFE-level so the FG.hud export
  // block at the bottom can reference them by name (the export
  // block lists function symbols, not el.X, so the function has to
  // be at the IIFE level).
  let _pickupHintTimer = null;
  function setPickupHint(text, kind) {
    if (!el || !el.pickupHint) return;
    el.pickupHint.textContent = text;
    el.pickupHint.classList.remove('amt');
    if (kind === 'amt') el.pickupHint.classList.add('amt');
    el.pickupHint.classList.add('visible');
    if (_pickupHintTimer) clearTimeout(_pickupHintTimer);
    _pickupHintTimer = setTimeout(() => {
      if (el.pickupHint) el.pickupHint.classList.remove('visible');
      _pickupHintTimer = null;
    }, 600);
  }
  function clearPickupHint() {
    if (!el || !el.pickupHint) return;
    el.pickupHint.classList.remove('visible');
    if (_pickupHintTimer) { clearTimeout(_pickupHintTimer); _pickupHintTimer = null; }
  }

  function init() {
    if (el.root) return;
    const root = document.createElement('div');
    root.id = 'fps-hud';
    Object.assign(root.style, {
      position: 'fixed',
      inset: '0',
      pointerEvents: 'none',
      zIndex: '999',
      fontFamily: 'Consolas, "Courier New", monospace',
      color: '#fff',
      userSelect: 'none',
    });
    document.body.appendChild(root);

    // --- Crosshair (center) ----------------------------------------
    const cross = document.createElement('div');
    cross.id = 'fps-crosshair';
    Object.assign(cross.style, {
      position: 'absolute',
      left: '50%',
      top: '50%',
      width: '28px',
      height: '28px',
      transform: 'translate(-50%, -50%)',
      transition: 'transform 60ms ease-out',
      willChange: 'transform',
    });
    root.appendChild(cross);

    // Round-3 design P1-1: per-weapon crosshair SVG. The weapon's id selects
    // a different cross style; the HUD's setWeapon() swaps the innerHTML.
    function crosshairSVG(weaponId) {
      switch (weaponId) {
        case 'shotgun':   // 8 spread dots in a ring
          return `<svg viewBox="0 0 32 32" width="32" height="32" xmlns="http://www.w3.org/2000/svg">
            ${[0,1,2,3,4,5,6,7].map(i => {
              const a = (i / 8) * Math.PI * 2;
              const x = 16 + Math.cos(a) * 9;
              const y = 16 + Math.sin(a) * 9;
              return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="1.4" fill="#ffffff" />`;
            }).join('')}
            <circle cx="16" cy="16" r="1.0" fill="#ffffff" />
          </svg>`;
        case 'knife':     // just a center dot
          return `<svg viewBox="0 0 28 28" width="28" height="28" xmlns="http://www.w3.org/2000/svg">
            <circle cx="14" cy="14" r="2" fill="#ffffff" />
          </svg>`;
        case 'grenade':   // small cross + arc
          return `<svg viewBox="0 0 28 28" width="28" height="28" xmlns="http://www.w3.org/2000/svg">
            <g fill="none" stroke="#ffffff" stroke-width="1.4" stroke-linecap="round" opacity="0.9">
              <line x1="14" y1="4"  x2="14" y2="10" />
              <line x1="14" y1="18" x2="14" y2="24" />
              <line x1="4"  y1="14" x2="10" y2="14" />
              <line x1="18" y1="14" x2="24" y2="14" />
            </g>
            <path d="M 7 22 Q 14 26 21 22" fill="none" stroke="#88ff66" stroke-width="1.2" opacity="0.7"/>
          </svg>`;
        case 'm4a1':      // thin cross + center dot
          return `<svg viewBox="0 0 28 28" width="28" height="28" xmlns="http://www.w3.org/2000/svg">
            <g fill="none" stroke="#ffffff" stroke-width="1.0" stroke-linecap="round" opacity="0.85">
              <line x1="14" y1="4"  x2="14" y2="10" />
              <line x1="14" y1="18" x2="14" y2="24" />
              <line x1="4"  y1="14" x2="10" y2="14" />
              <line x1="18" y1="14" x2="24" y2="14" />
            </g>
            <circle cx="14" cy="14" r="0.9" fill="#ffffff" />
          </svg>`;
        case 'ak47':      // standard cross
        case 'pistol':    // default
        default:
          return `<svg viewBox="0 0 28 28" width="28" height="28" xmlns="http://www.w3.org/2000/svg">
            <g fill="none" stroke="#ffffff" stroke-width="1.6" stroke-linecap="round" opacity="0.95">
              <line x1="14" y1="2"  x2="14" y2="9"  />
              <line x1="14" y1="19" x2="14" y2="26" />
              <line x1="2"  y1="14" x2="9"  y2="14" />
              <line x1="19" y1="14" x2="26" y2="14" />
            </g>
            <circle cx="14" cy="14" r="1.4" fill="#ffffff" stroke="none" />
          </svg>`;
      }
    }
    cross.innerHTML = crosshairSVG('pistol');

    // --- HP bar (bottom-left) --------------------------------------
    const hpWrap = document.createElement('div');
    hpWrap.id = 'fps-hp';
    Object.assign(hpWrap.style, {
      position: 'absolute',
      left: '24px',
      bottom: '24px',
      minWidth: '260px',
      padding: '10px 14px',
      background: 'rgba(0,0,0,0.55)',
      border: '1px solid rgba(255,80,80,0.45)',
      borderRadius: '6px',
      backdropFilter: 'blur(2px)',
    });
    hpWrap.innerHTML = `
      <div style="font-size:12px; letter-spacing:1px; color:#ffb0b0; margin-bottom:4px;">HP</div>
      <div style="position:relative; height:14px; background:rgba(60,10,10,0.7); border:1px solid rgba(255,80,80,0.4);">
        <div id="fps-hp-fill" style="position:absolute; left:0; top:0; bottom:0; width:100%; background:linear-gradient(90deg,#c81919,#ff4848); transition:width 140ms ease-out;"></div>
        <div id="fps-hp-text" style="position:absolute; inset:0; display:flex; align-items:center; justify-content:center; font-size:13px; font-weight:bold; text-shadow:0 0 4px #000;">100 / 100</div>
      </div>
    `;
    root.appendChild(hpWrap);

    // --- Ammo + weapon (bottom-right) ------------------------------
    const ammoWrap = document.createElement('div');
    ammoWrap.id = 'fps-ammo';
    Object.assign(ammoWrap.style, {
      position: 'absolute',
      right: '24px',
      bottom: '24px',
      minWidth: '240px',
      padding: '10px 14px',
      background: 'rgba(0,0,0,0.55)',
      border: '1px solid rgba(120,200,255,0.45)',
      borderRadius: '6px',
      textAlign: 'right',
      backdropFilter: 'blur(2px)',
    });
    ammoWrap.innerHTML = `
      <div id="fps-weapon-name" style="font-size:13px; letter-spacing:1px; color:#9fdcff; margin-bottom:6px;">🔫 手枪 Desert Eagle</div>
      <div style="display:flex; align-items:baseline; justify-content:flex-end; gap:8px;">
        <div id="fps-ammo-current" style="font-size:42px; font-weight:bold; line-height:1; color:#fff; text-shadow:0 0 8px rgba(120,200,255,0.55), 1px 1px 0 rgba(0,0,0,0.8), -1px -1px 0 rgba(0,0,0,0.4);">8</div>
        <div id="fps-ammo-mag" style="font-size:20px; color:#9fdcff;">/ 8</div>
      </div>
      <div id="fps-ammo-reserve" style="font-size:12px; color:#a8b0c0; margin-top:2px;">∞ 备弹</div>
      <div id="fps-reload-bar" style="position:relative; height:6px; margin-top:8px; background:rgba(120,200,255,0.18); border-radius:2px; overflow:hidden; opacity:0; transition:opacity 120ms;">
        <div id="fps-reload-fill" style="position:absolute; left:0; top:0; bottom:0; width:0%; background:#9fdcff;"></div>
      </div>
    `;
    root.appendChild(ammoWrap);

    // --- Kill feed (top-center) ------------------------------------
    const feed = document.createElement('div');
    feed.id = 'fps-killfeed';
    Object.assign(feed.style, {
      position: 'absolute',
      left: '50%',
      top: '60px',
      transform: 'translateX(-50%)',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      gap: '6px',
      pointerEvents: 'none',
    });
    root.appendChild(feed);

    // --- Hit marker (3D-projected dots) ----------------------------
    const hitLayer = document.createElement('div');
    hitLayer.id = 'fps-hitlayer';
    Object.assign(hitLayer.style, {
      position: 'absolute',
      inset: '0',
      pointerEvents: 'none',
    });
    root.appendChild(hitLayer);

    // --- Damage flash (red vignette) -------------------------------
    const dmg = document.createElement('div');
    dmg.id = 'fps-damage';
    Object.assign(dmg.style, {
      position: 'absolute',
      inset: '0',
      pointerEvents: 'none',
      opacity: '0',
      background: 'radial-gradient(ellipse at center, rgba(255,0,0,0) 30%, rgba(255,0,0,0.55) 70%, rgba(180,0,0,0.85) 100%)',
      transition: 'opacity 280ms ease-out',
    });
    root.appendChild(dmg);

    // --- Low-HP persistent red overlay (round-5 design P1-1) ---------
    const lowHP = document.createElement('div');
    lowHP.id = 'fps-low-hp';
    Object.assign(lowHP.style, {
      position: 'absolute',
      inset: '0',
      pointerEvents: 'none',
      opacity: '0',
      background: 'radial-gradient(ellipse at center, rgba(255,0,0,0) 45%, rgba(255,0,0,0.45) 80%, rgba(160,0,0,0.85) 100%)',
      transition: 'opacity 320ms ease-out',
      zIndex: '998',
    });
    root.appendChild(lowHP);

    // --- Score (top-left) ------------------------------------------
    const scoreBox = document.createElement('div');
    scoreBox.id = 'fps-score';
    Object.assign(scoreBox.style, {
      position: 'absolute',
      left: '24px',
      top: '24px',
      padding: '8px 14px',
      background: 'rgba(0,0,0,0.5)',
      border: '1px solid rgba(255,255,255,0.18)',
      borderRadius: '6px',
      fontSize: '14px',
      letterSpacing: '1px',
    });
    scoreBox.innerHTML = `<span style="color:#9fdcff;">击杀</span> <span id="fps-kills" style="color:#fff; font-weight:bold;">0</span> &nbsp; <span style="color:#9fdcff;">得分</span> <span id="fps-score-val" style="color:#fff; font-weight:bold;">0</span>`;
    root.appendChild(scoreBox);

    // --- Wave / mode (top-right) -----------------------------------
    const wave = document.createElement('div');
    wave.id = 'fps-wave';
    Object.assign(wave.style, {
      position: 'absolute',
      right: '24px',
      top: '24px',
      padding: '8px 14px',
      background: 'rgba(0,0,0,0.5)',
      border: '1px solid rgba(255,200,80,0.45)',
      borderLeft: '4px solid #ffd870',  // round-2 art: yellow accent stripe
      borderRadius: '6px',
      fontSize: '13px',
      color: '#ffd870',
      letterSpacing: '1px',
    });
    wave.textContent = '生化模式 · 第 1 波';
    root.appendChild(wave);

    // --- Round-4 design P1-3: countdown timer under the wave box. ---
    const timer = document.createElement('div');
    timer.id = 'fps-timer';
    Object.assign(timer.style, {
      position: 'absolute',
      right: '24px',
      top: '60px',
      padding: '4px 10px',
      background: 'rgba(0,0,0,0.5)',
      border: '1px solid rgba(255,255,255,0.18)',
      borderRadius: '4px',
      fontSize: '12px',
      color: '#cfe7c6',
      letterSpacing: '1px',
      fontFamily: 'Consolas, monospace',
    });
    timer.textContent = '⏱ 5:00';
    root.appendChild(timer);

    // --- Keybind hint strip (bottom-center, round-1 fix) ------------
    // P1-5 (design): the only way to discover reload/grenade/knife was the
    // start overlay. Show a small one-liner that fades in 3s after start
    // and stays as a subtle reminder.
    const hint = document.createElement('div');
    hint.id = 'fps-hint';
    Object.assign(hint.style, {
      position: 'absolute',
      left: '50%',
      bottom: '16px',
      transform: 'translateX(-50%)',
      padding: '6px 18px',
      background: 'rgba(0,0,0,0.4)',
      border: '1px solid rgba(120,180,120,0.3)',
      borderRadius: '4px',
      color: '#88a688',
      fontSize: '12px',
      letterSpacing: '1px',
      opacity: '0',
      transition: 'opacity 600ms ease-out',
      whiteSpace: 'nowrap',
    });
    hint.textContent = '1~6 切武器 · R 换弹 · G 投雷 · V 刀 · Q 上一把 · Ctrl 蹲下';
    root.appendChild(hint);
    // Fade in after 3s; never fade out (acts as a permanent cheat-sheet).
    setTimeout(() => { hint.style.opacity = '0.85'; }, 3000);

    // --- Crouch badge (round-12 extra-3-issues #2) --------------------
    // Small "蹲下 C" indicator that appears next to the HP bar when
    // the player is crouching. Hidden by default; setCrouch() flips it.
    // The badge is a tiny chip so it doesn't compete with the ammo box
    // or the HP bar; it sits just above the HP bar.
    const crouchBadge = document.createElement('div');
    crouchBadge.id = 'fps-crouch';
    Object.assign(crouchBadge.style, {
      position: 'absolute',
      left: '24px',
      bottom: '92px',                          // just above HP bar (HP at 24px, ~50px tall)
      padding: '4px 10px',
      background: 'rgba(20,40,30,0.85)',
      border: '1px solid rgba(140,200,140,0.6)',
      borderRadius: '4px',
      color: '#a8e0a8',
      fontSize: '11px',
      fontWeight: 'bold',
      letterSpacing: '1px',
      pointerEvents: 'none',
      opacity: '0',
      transition: 'opacity 180ms ease-out',
      zIndex: '998',
      boxShadow: '0 0 6px rgba(140,200,140,0.4)',
    });
    crouchBadge.textContent = '⬇ 蹲下 C';
    root.appendChild(crouchBadge);

    // --- Radar (round-4 design P1-5) --------------------------------
    // Small bottom-right radar showing the player as a center dot, zombies
    // as red dots, ammo pickups as green dots, and the world as a faint
    // outline. North (positive Z) is up.
    const radar = document.createElement('canvas');
    radar.id = 'fps-radar';
    radar.width = 160;
    radar.height = 160;
    Object.assign(radar.style, {
      position: 'absolute',
      right: '24px',
      bottom: '110px',
      width: '120px',
      height: '120px',
      background: 'rgba(0,0,0,0.5)',
      border: '1px solid rgba(120,180,120,0.4)',
      borderRadius: '50%',
      opacity: '0.85',
      pointerEvents: 'none',
    });
    root.appendChild(radar);
    const radarCtx = radar.getContext('2d');
    let _radarTick = 0;
    function drawRadar() {
      const w = radar.width, h = radar.height;
      radarCtx.clearRect(0, 0, w, h);
      // Faint outer ring.
      radarCtx.strokeStyle = 'rgba(120,200,120,0.4)';
      radarCtx.lineWidth = 1.5;
      radarCtx.beginPath();
      radarCtx.arc(w/2, h/2, w/2 - 2, 0, Math.PI * 2);
      radarCtx.stroke();
      // Crosshair lines.
      radarCtx.strokeStyle = 'rgba(120,200,120,0.2)';
      radarCtx.beginPath();
      radarCtx.moveTo(w/2, 4); radarCtx.lineTo(w/2, h - 4);
      radarCtx.moveTo(4, h/2); radarCtx.lineTo(w - 4, h/2);
      radarCtx.stroke();
      // Player at center (green dot).
      radarCtx.fillStyle = '#9fdcff';
      radarCtx.beginPath();
      radarCtx.arc(w/2, h/2, 3, 0, Math.PI * 2);
      radarCtx.fill();
      // Map scale: 30m world -> 60px radar (1m = 2px).
      const scale = 2.0;
      const p = (FG.player && FG.player.position) ? FG.player.position : null;
      if (!p) return;
      // Zombies.
      const zs = FG.zombies || [];
      radarCtx.fillStyle = '#ff4040';
      for (const z of zs) {
        if (!z || !z.alive) continue;
        const dx = (z.position.x - p.x) * scale;
        // World +Z is north; in our top-down view, +Z is up on the radar.
        const dz = (p.z - z.position.z) * scale;
        const r = w/2 + dx, c = h/2 + dz;
        if (r < 2 || r > w - 2 || c < 2 || c > h - 2) continue;
        radarCtx.beginPath();
        radarCtx.arc(r, c, 2, 0, Math.PI * 2);
        radarCtx.fill();
      }
      // Ammo pickups.
      const ps = FG.pickups || [];
      radarCtx.fillStyle = '#88ff66';
      for (const pk of ps) {
        const dx = (pk.position.x - p.x) * scale;
        const dz = (p.z - pk.position.z) * scale;
        const r = w/2 + dx, c = h/2 + dz;
        if (r < 2 || r > w - 2 || c < 2 || c > h - 2) continue;
        radarCtx.beginPath();
        radarCtx.arc(r, c, 2, 0, Math.PI * 2);
        radarCtx.fill();
      }
    }
    // Throttle to 5Hz to keep the canvas paint cost low.
    setInterval(() => { try { drawRadar(); } catch (_) { /* ignore */ } }, 200);

    // --- round-14 minimap (200x200 top-right) ------------------------
    // The canvas element lives in index.html (#fps-minimap). We grab
    // the 2D context here and own the redraw loop. Plan B will set
    // the player + zombie + pickup dots; we drive the per-frame draw.
    const minimap = document.getElementById('fps-minimap');
    const minimapCtx = minimap ? minimap.getContext('2d') : null;
    const minimapState = { lastDraw: 0 };
    function drawMinimap(now) {
      if (!minimapCtx) return;
      const w = minimap.width, h = minimap.height;
      minimapCtx.clearRect(0, 0, w, h);
      // Faint background grid (4 quadrants).
      minimapCtx.strokeStyle = 'rgba(120,200,120,0.15)';
      minimapCtx.lineWidth = 1;
      minimapCtx.beginPath();
      minimapCtx.moveTo(w/2, 0); minimapCtx.lineTo(w/2, h);
      minimapCtx.moveTo(0, h/2); minimapCtx.lineTo(w, h/2);
      minimapCtx.stroke();
      // Faint outer ring.
      minimapCtx.strokeStyle = 'rgba(120,200,120,0.35)';
      minimapCtx.beginPath();
      minimapCtx.arc(w/2, h/2, w/2 - 2, 0, Math.PI * 2);
      minimapCtx.stroke();
      // World → minimap scale: the world is 100x100m (±50 wall), we
      // show 1m = 1.8px so the full arena takes up most of the
      // minimap. North (positive Z) is up.
      const p = (FG.player && FG.player.position) ? FG.player.position : null;
      if (!p) return;
      const scale = 1.8;
      // Draw a 100m square outline so the player can see the world
      // bounds.
      minimapCtx.strokeStyle = 'rgba(120,200,120,0.30)';
      minimapCtx.lineWidth = 1;
      minimapCtx.strokeRect(
        w/2 + (-50 - p.x) * scale,
        h/2 + (-50 - p.z) * scale,
        100 * scale,
        100 * scale
      );
      // Player (cyan, with a heading triangle).
      minimapCtx.fillStyle = '#9fdcff';
      minimapCtx.beginPath();
      minimapCtx.arc(w/2, h/2, 3, 0, Math.PI * 2);
      minimapCtx.fill();
      // Heading indicator: small triangle pointing along the
      // camera's forward direction.
      if (FG.camera) {
        const fwd = new (window.THREE || (window.FPSGame && window.FPSGame.THREE) || { Vector3: function(x,y,z){this.x=x;this.y=y;this.z=z;}}).Vector3();
        FG.camera.getWorldDirection(fwd);
        minimapCtx.strokeStyle = '#9fdcff';
        minimapCtx.lineWidth = 1.5;
        minimapCtx.beginPath();
        minimapCtx.moveTo(w/2, h/2);
        minimapCtx.lineTo(w/2 + fwd.x * 14, h/2 - fwd.z * 14);
        minimapCtx.stroke();
      }
      // Zombies (red dots).
      const zs = FG.zombies || [];
      minimapCtx.fillStyle = '#ff4040';
      for (const z of zs) {
        if (!z || !z.alive) continue;
        if (!z.position) continue;
        const r = w/2 + (z.position.x - p.x) * scale;
        const c = h/2 + (z.position.z - p.z) * scale;
        if (r < 1 || r > w - 1 || c < 1 || c > h - 1) continue;
        minimapCtx.beginPath();
        minimapCtx.arc(r, c, 2, 0, Math.PI * 2);
        minimapCtx.fill();
      }
      // Pickups (medkit = white, ammo = green).
      const ps = FG.pickups || [];
      for (const pk of ps) {
        if (!pk || !pk.position) continue;
        const kind = (pk.userData && pk.userData.kind) || 'ammo';
        minimapCtx.fillStyle = kind === 'medkit' ? '#ffffff' : '#88ff66';
        const r = w/2 + (pk.position.x - p.x) * scale;
        const c = h/2 + (pk.position.z - p.z) * scale;
        if (r < 1 || r > w - 1 || c < 1 || c > h - 1) continue;
        minimapCtx.beginPath();
        minimapCtx.arc(r, c, 2, 0, Math.PI * 2);
        minimapCtx.fill();
      }
      // Weapon drops (gold dots).
      const wds = FG.weaponDrops || [];
      minimapCtx.fillStyle = '#ffd870';
      for (const wd of wds) {
        if (!wd || !wd.mesh || !wd.mesh.position) continue;
        const r = w/2 + (wd.mesh.position.x - p.x) * scale;
        const c = h/2 + (wd.mesh.position.z - p.z) * scale;
        if (r < 1 || r > w - 1 || c < 1 || c > h - 1) continue;
        minimapCtx.beginPath();
        minimapCtx.arc(r, c, 2.5, 0, Math.PI * 2);
        minimapCtx.fill();
      }
    }
    // Throttle to 8 Hz so the minimap doesn't burn frames; the radar
    // above is already at 5Hz.
    setInterval(() => { try { drawMinimap(performance.now()); } catch (_) { /* ignore */ } }, 125);

    // --- round-14 pickup-prompt hint banner ---------------------------
    // #fps-pickup-hint lives in index.html. We grab the ref and
    // expose a setter `setPickupHint(text, kind)` that flips the
    // .visible class for 0.6s. The hint is also re-evaluated every
    // tick (in tick()) so a "press E to pick up X" banner auto-shows
    // when the player is near a weapon drop.
    //
    // The setPickupHint / clearPickupHint FUNCTIONS are declared at
    // IIFE-level above (so the FG.hud export can reference them by
    // name). Inside init() we just store the DOM ref in el and
    // register it on el.setPickupHint so callers can call
    // hud.setPickupHint(text, kind) from any module.
    const pickupHint = document.getElementById('fps-pickup-hint');
    el.pickupHint = pickupHint;
    el.setPickupHint = setPickupHint;
    el.clearPickupHint = clearPickupHint;
    // Expose the minimap redraw for tests / siblings to call
    // manually if they need a synchronous paint.
    el.drawMinimap = drawMinimap;
    el.minimapCanvas = minimap;

    // --- Load / Pause overlay (pointer-events: auto so the button works) ---
    // round-12 extra-3-issues #1: cursor:default on the overlay so the
    // user can see their mouse on the Start page. The body inherits
    // cursor:none from the canvas-side game logic; PointerLockControls
    // hides the cursor once isLocked===true, so the start page (where
    // isLocked===false) must explicitly restore the default cursor.
    // The Start button still gets cursor:pointer (set inline below).
    const overlay = document.createElement('div');
    overlay.id = 'fps-overlay';
    Object.assign(overlay.style, {
      position: 'absolute',
      inset: '0',
      background: 'radial-gradient(ellipse at center, rgba(0,0,0,0.6) 0%, rgba(0,0,0,0.95) 100%)',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '20px',
      pointerEvents: 'auto',
      color: '#fff',
      fontFamily: 'Consolas, "Courier New", monospace',
      cursor: 'default',  // round-12: keep the OS cursor visible
    });
    overlay.innerHTML = `
      <div style="font-size:48px; font-weight:bold; letter-spacing:6px; color:#ff4040; text-shadow:0 0 12px rgba(255,80,80,0.7);">生 化 模 式</div>
      <div style="font-size:16px; color:#c0c8d4; max-width:520px; text-align:center; line-height:1.6;">
        WASD 移动 · Shift 冲刺 · Space 跳跃 · Ctrl 蹲伏 · 鼠标视角<br>
        1~6 切武器 · R 换弹 · G 投雷 · 鼠标左键开火 / 挥刀
      </div>
      <button id="fps-start" style="font-size:22px; padding:14px 36px; background:linear-gradient(180deg,#c81919,#7a0c0c); color:#fff; border:2px solid #ff5050; border-radius:6px; cursor:pointer; font-family:inherit; letter-spacing:3px; box-shadow:0 0 18px rgba(255,80,80,0.4);">开始游戏</button>
      <div style="font-size:11px; color:#7b8090; margin-top:8px;">© FPS GAME — 点击开始后请再次点击屏幕锁定鼠标</div>
    `;
    root.appendChild(overlay);

    el = {
      root, cross, hpWrap,
      hpFill: hpWrap.querySelector('#fps-hp-fill'),
      hpText: hpWrap.querySelector('#fps-hp-text'),
      ammoWrap,
      ammoBox: ammoWrap,
      weaponName: ammoWrap.querySelector('#fps-weapon-name'),
      ammoCurrent: ammoWrap.querySelector('#fps-ammo-current'),
      ammoMag: ammoWrap.querySelector('#fps-ammo-mag'),
      ammoReserve: ammoWrap.querySelector('#fps-ammo-reserve'),
      reloadBar: ammoWrap.querySelector('#fps-reload-bar'),
      reloadFill: ammoWrap.querySelector('#fps-reload-fill'),
      feed, hitLayer, dmg, lowHP, scoreBox,
      killsText: scoreBox.querySelector('#fps-kills'),
      scoreText: scoreBox.querySelector('#fps-score-val'),
      wave, timer, overlay,
      startBtn: overlay.querySelector('#fps-start'),
      crouchBadge,           // round-12 extra-3-issues #2
      // round-14 physics: pickup-prompt hint + minimap refs. These
      // were assigned to el.pickupHint / el.setPickupHint above
      // and the el.minimapCanvas / el.drawMinimap below; we re-
      // list them here so the object-literal reassignment doesn't
      // wipe them out.
      pickupHint, setPickupHint: setPickupHint, clearPickupHint: clearPickupHint,
      minimapCanvas: minimap, drawMinimap: drawMinimap,
    };

    el.startBtn.addEventListener('click', () => {
      el.overlay.style.display = 'none';
      // round-12 extra-3-issues #1: when the game starts, flip the body
      // cursor to none (PointerLockControls also hides the OS cursor once
      // locked, but some browsers keep the default cursor visible until
      // the first mousemove inside the lock — explicitly setting it
      // here ensures the user sees a seamless transition).
      try { document.body.style.cursor = 'none'; } catch (_) {}
      try { el.root.style.cursor = 'none'; } catch (_) {}
      // Round-4: kick off the AudioContext on user gesture (otherwise
      // browsers block playback).
      if (FG.audio && typeof FG.audio.ensure === 'function') FG.audio.ensure();
      // Ask for pointer lock on the canvas.
      if (FG.controls && typeof FG.controls.lock === 'function') FG.controls.lock();
      else if (FG.renderer && FG.renderer.domElement.requestPointerLock) {
        FG.renderer.domElement.requestPointerLock();
      }
    });
    // When the player pauses (ESC) and the pointer lock releases, the
    // OS cursor reappears but our body cursor:none stays on. Restore it
    // to default so the user can interact with whatever UI is on top.
    document.addEventListener('pointerlockchange', () => {
      if (!document.pointerLockElement) {
        try { document.body.style.cursor = 'default'; } catch (_) {}
        try { el.root.style.cursor = 'default'; } catch (_) {}
      } else {
        try { document.body.style.cursor = 'none'; } catch (_) {}
        try { el.root.style.cursor = 'none'; } catch (_) {}
      }
    });
  }

  // ---- Public methods ---------------------------------------------
  function setPlayerHP(hp, hpMax) {
    if (!el.hpFill) return;
    const pct = Math.max(0, Math.min(1, hp / hpMax));
    el.hpFill.style.width = (pct * 100).toFixed(1) + '%';
    el.hpText.textContent = `${Math.max(0, Math.round(hp))} / ${hpMax}`;
    // round-5 design P1-1: persistent low-HP red overlay
    if (el.lowHP) {
      let alpha = 0;
      if (pct < 0.05)      alpha = 0.55 + 0.20 * Math.sin(performance.now() * 0.005);  // 0.5Hz pulse
      else if (pct < 0.15) alpha = 0.40;
      else if (pct < 0.25) alpha = 0.20;
      el.lowHP.style.opacity = String(Math.max(0, alpha));
    }
    if (pct < 0.3) {
      el.hpFill.style.background = 'linear-gradient(90deg,#7a0c0c,#c81919)';
      // Round-2 art P1-2: low-HP pulse — animate the box-shadow of the wrap.
      el.hpWrap.style.boxShadow = '0 0 12px rgba(255,40,40,0.6)';
      el.hpWrap.style.animation = 'fps-hp-pulse 700ms ease-in-out infinite';
      ensureHpKeyframes();
    } else if (pct < 0.6) {
      el.hpFill.style.background = 'linear-gradient(90deg,#c87a19,#ffb448)';
      el.hpWrap.style.boxShadow = 'none';
      el.hpWrap.style.animation = 'none';
    } else {
      el.hpFill.style.background = 'linear-gradient(90deg,#c81919,#ff4848)';
      el.hpWrap.style.boxShadow = 'none';
      el.hpWrap.style.animation = 'none';
    }
  }

  // Inject the @keyframes for low-HP pulse once.
  let _hpKfInjected = false;
  function ensureHpKeyframes() {
    if (_hpKfInjected) return;
    _hpKfInjected = true;
    const s = document.createElement('style');
    s.textContent = `@keyframes fps-hp-pulse {
      0%   { box-shadow: 0 0 6px  rgba(255,40,40,0.3); }
      50%  { box-shadow: 0 0 18px rgba(255,40,40,0.85); }
      100% { box-shadow: 0 0 6px  rgba(255,40,40,0.3); }
    }`;
    document.head.appendChild(s);
  }

  function setWeapon(weapon) {
    if (!el.weaponName) return;
    el.weaponName.textContent = `${weapon.icon || '·'} ${weapon.name}`;
    applyWeaponLayout(weapon);
    // Round-3 design P1-1: per-weapon crosshair.
    if (el.cross && typeof crosshairSVG === 'function') {
      el.cross.innerHTML = crosshairSVG(weapon.id || 'pistol');
    }
  }

  function applyWeaponLayout(weapon) {
    if (!el.ammoWrap) return;
    // Melee: hide the magazine numbers, show "近战 ∞"
    // Throwable: show icon + count, hide magazine numbers
    // Gun: standard mag / reserve
    const t = weapon.type || 'gun';
    if (t === 'melee') {
      el.ammoCurrent.style.display = 'none';
      el.ammoMag.style.display = 'none';
      el.ammoReserve.style.display = 'inline';
      el.ammoReserve.textContent = '近战 · 无需弹药';
    } else if (t === 'throwable') {
      // Show big icon + count (e.g., 💣 3).
      el.ammoCurrent.style.display = 'inline';
      el.ammoCurrent.textContent = String(weapon.ammo.mag);
      el.ammoCurrent.style.fontSize = '32px';
      el.ammoMag.style.display = 'inline';
      el.ammoMag.textContent = ` × ${weapon.icon || ''}`;
      el.ammoReserve.style.display = 'inline';
      el.ammoReserve.textContent = `G 投掷 · 落地 1.5s 爆炸`;
    } else {
      // gun
      el.ammoCurrent.style.display = 'inline';
      el.ammoCurrent.style.fontSize = '42px';   // round-5: 38 → 42
      // round-12 fix-weapons-balance: applyWeaponLayout() is called both
      // on weapon switch (via setWeapon → applyWeaponLayout) AND on
      // every shot (via updateAmmo → applyWeaponLayout). To make sure
      // the layout function alone produces a correct DOM, ALSO write
      // the live ammoCurrent count here. Previously this branch only
      // set ammoMag = "/ magMax" and never touched ammoCurrent, so
      // setWeapon() on a fresh switch could leave the screen showing
      // the previous weapon's mag count until the next fire().
      el.ammoCurrent.textContent = String(weapon.ammo.mag);
      el.ammoMag.style.display = 'inline';
      el.ammoMag.textContent = `/ ${weapon.ammo.magMax}`;
      el.ammoReserve.style.display = 'inline';
      el.ammoReserve.textContent = weapon.ammo.reserve === Infinity
        ? '∞ 备弹'
        : `${weapon.ammo.reserve} 备弹`;
    }
  }

  // round-12 fix-weapons-balance: updateAmmo() was a no-op that just
  // re-ran applyWeaponLayout() — but applyWeaponLayout() for the gun
  // branch only sets ammoMag.textContent to '/ magMax' (the static max),
  // it NEVER writes the live `weapon.ammo.mag` into ammoCurrent.textContent.
  // Result: every time weapons.js called hud.updateAmmo(weapon) the ammo
  // number on screen stayed frozen at whatever setWeapon() set it to
  // (which is also wrong — setWeapon() didn't write ammoCurrent either
  // since applyWeaponLayout only writes ammoMag). The user's #2 bug.
  //
  // The fix is to overwrite the LIVE ammo counts here on every call:
  //   - gun       : ammoCurrent = current mag, ammoMag = "/ magMax"
  //                 ammoReserve = live reserve (or ∞)
  //   - throwable : ammoCurrent = current mag, ammoMag = "× icon"
  //   - melee     : no change
  function updateAmmo(weapon) {
    if (!el.ammoCurrent || !weapon) return;
    const t = weapon.type || 'gun';
    if (t === 'gun') {
      // Round-12: also re-run applyWeaponLayout so a mid-fight switch
      // (grenade → gun) cleanly restores the gun layout (fontSize 42px,
      // / magMax format). Without this, switching from grenade to m4a1
      // could leave the ammo display in the throwable's "× 3" format.
      applyWeaponLayout(weapon);
      // Overwrite the live mag number — this is the actual fix for the
      // "弹药 UI 不变" bug. ammoCurrent is the big 42px number, ammoMag
      // is the small "/ N" suffix. ammoReserve is the small grey "X 备弹".
      const liveMag = (typeof weapon.ammo.mag === 'number') ? weapon.ammo.mag : 0;
      el.ammoCurrent.textContent = String(liveMag);
      el.ammoMag.textContent = `/ ${weapon.ammo.magMax}`;
      if (el.ammoReserve) {
        el.ammoReserve.textContent = weapon.ammo.reserve === Infinity
          ? '∞ 备弹'
          : `${weapon.ammo.reserve} 备弹`;
      }
    } else if (t === 'throwable') {
      applyWeaponLayout(weapon);
      // The throwable branch already sets ammoCurrent from weapon.ammo.mag,
      // but we re-write here so it's idempotent and matches the gun path.
      el.ammoCurrent.textContent = String(weapon.ammo.mag);
      el.ammoMag.textContent = ` × ${weapon.icon || ''}`;
    } else {
      // melee: no live ammo to display
      applyWeaponLayout(weapon);
    }
  }

  function tick(dt, weaponState) {
    if (!el.cross) return;
    // Crosshair scale from weapon state.
    if (weaponState) {
      const s = weaponState.crosshairScale || 1;
      el.cross.style.transform = `translate(-50%, -50%) scale(${s.toFixed(3)})`;
    }
    // round-12 extra-3-issues #2: poll FG.player.isCrouching each tick
    // and flip the crouch badge opacity. Tied to the player state
    // machine (not the global keydown handler) so it stays correct
    // even if the player.setCrouch() call came from somewhere else
    // (e.g. a script trigger or a paused-state restore).
    const player = FG.player;
    if (player && el.crouchBadge) {
      const want = !!player.isCrouching;
      const target = want ? '1' : '0';
      if (el.crouchBadge.style.opacity !== target) {
        el.crouchBadge.style.opacity = target;
      }
    }
    // Reload bar fill.
    if (weaponState && weaponState.reloading) {
      el.reloadBar.style.opacity = '1';
      const w = FG.currentWeapon;
      if (w && w.reloadTime) {
        const pct = 1 - weaponState.reloadTimer / w.reloadTime;
        el.reloadFill.style.width = (pct * 100).toFixed(1) + '%';
      }
    } else if (el.reloadBar) {
      el.reloadBar.style.opacity = '0';
    }
    // Hit markers decay.
    for (let i = hitMarkers.length - 1; i >= 0; i--) {
      const h = hitMarkers[i];
      h.life -= dt;
      if (h.life <= 0) {
        if (h.dom && h.dom.parentNode) h.dom.parentNode.removeChild(h.dom);
        hitMarkers.splice(i, 1);
      } else {
        h.dom.style.opacity = (h.life / h.maxLife).toFixed(2);
      }
    }
    // round-14 physics: pickup-prompt auto-hint. Scan for nearby
    // weapon drops (within 1.5m of the player) and show a
    // "按 E 拾取 <weaponName>" banner. This is a passive re-arm
    // — it doesn't fight with the active 0.6s banner (which has
    // priority). If the banner is already visible from a recent
    // event, we skip the auto-eval so we don't clobber an in-
    // progress "+30 HP" message.
    if (el.pickupHint && el.setPickupHint && player && player.position) {
      const isVisible = el.pickupHint.classList.contains('visible');
      // If the banner is already showing, leave it alone (active
      // 0.6s event takes priority). The auto-hint re-evaluates
      // once the visible class has cleared.
      if (!isVisible) {
        const wds = FG.weaponDrops || [];
        let nearest = null;
        let nearestDist = Infinity;
        for (const wd of wds) {
          if (!wd || !wd.mesh || !wd.mesh.position) continue;
          const dx = wd.mesh.position.x - player.position.x;
          const dz = wd.mesh.position.z - player.position.z;
          const dist = Math.hypot(dx, dz);
          if (dist < 1.5 && dist < nearestDist) {
            nearest = wd;
            nearestDist = dist;
          }
        }
        if (nearest) {
          // Use the weapon template's display name (武器 inventory
          // instance shares the id but we read the template for
          // the friendly Chinese name).
          const tpl = (FG.weapons || []).find((w) => w.id === nearest.weaponId);
          const name = tpl ? tpl.name : nearest.weaponId;
          el.setPickupHint(`按 E 拾取 ${name}`);
        }
      }
    }
  }

  function onShotFired() {
    // tiny punch to crosshair — actually driven by state.crosshairScale in tick.
  }

  function onZombieHit(zombieObj, worldPoint, dmg) {
    // Spawn a small hit dot at the impact's screen position.
    // round-10 fix-fire-feedback: bumped from 16px / 1.5px border to
    // 24px / 2.5px border so the hit-marker is actually visible on
    // the dark bio-lab background. Was the user's #1 complaint about
    // "I don't see hit feedback".
    if (!el.hitLayer) return;
    const camera = FG.camera;
    const renderer = FG.renderer;
    if (!camera || !renderer) return;
    const v = worldPoint.clone().project(camera);
    const x = (v.x * 0.5 + 0.5) * renderer.domElement.clientWidth;
    const y = (-v.y * 0.5 + 0.5) * renderer.domElement.clientHeight;
    if (v.z > 1) return; // behind camera
    const dot = document.createElement('div');
    Object.assign(dot.style, {
      position: 'absolute',
      left: `${x - 12}px`,
      top: `${y - 12}px`,
      width: '24px',
      height: '24px',
      border: '2.5px solid #ff5050',
      borderRadius: '50%',
      transform: 'scale(0.4)',
      transition: 'transform 80ms ease-out, opacity 220ms ease-out',
      pointerEvents: 'none',
      boxShadow: '0 0 8px rgba(255,80,80,0.7)',
    });
    el.hitLayer.appendChild(dot);
    requestAnimationFrame(() => { dot.style.transform = 'scale(1.3)'; });
    hitMarkers.push({ dom: dot, life: 0.28, maxLife: 0.28 });
    // round-14 physics: flash the pickup-hint banner briefly with
    // a small "+N" body-shot indicator so the player gets
    // feedback even on a non-headshot. The banner has a 0.6s
    // visible window; the next shot will refresh the text and
    // re-arm the timer.
    if (el.setPickupHint && dmg) {
      try { el.setPickupHint(`+${Math.round(dmg)}`, 'amt'); } catch (_) {}
    }
  }

  // round-10 fix-fire-feedback: damage floater — a "+28" or "+100"
  // string that pops up over the impact point and floats up 50px
  // while fading out over 0.5s. Makes the hit feel kinetic and
  // gives the player immediate feedback on damage dealt (esp. for
  // headshots which now show "+100" instead of just a dot).
  //
  // round-14 physics: also flashes the #fps-pickup-hint banner with
  // a "+N" amount when the damage is high (headshot = 100) so the
  // player gets the same banner feedback on a kill confirm. The
  // pickup-hint is the new round-14 spec banner; reusing it here
  // means we don't have to add a separate "kill confirm" UI.
  //
  // Implementation note: the world point is 3D-projected to screen
  // coordinates at spawn time. We don't re-project per-frame because
  // (a) the cost would be high on multi-hit auto-fire, (b) the
  // floater's life is short (0.5s) and the world point doesn't move
  // much relative to the camera in that window. For moving zombies
  // the floater "lags" slightly behind — this is the same trade-off
  // the existing kill feed uses and feels fine in practice.
  function showDamageFloat(dmg, worldPoint) {
    if (!el.hitLayer) return;
    // round-14: side-effect the pickup-hint banner with the damage
    // number (yellow "amt" style for body shots, red for headshots).
    // The banner has a 0.6s visible window, so back-to-back shots
    // will simply re-arm the timer (the textContent gets the latest
    // value).
    if (el.setPickupHint) {
      try {
        el.setPickupHint(`+${Math.round(dmg)}${dmg >= 100 ? ' 爆头' : ''}`, dmg >= 100 ? 'amt' : 'amt');
      } catch (_) {}
    }
    const camera = FG.camera;
    const renderer = FG.renderer;
    if (!camera || !renderer || !worldPoint || !worldPoint.clone) return;
    const v = worldPoint.clone().project(camera);
    if (v.z > 1) return; // behind camera
    const x = (v.x * 0.5 + 0.5) * renderer.domElement.clientWidth;
    const y = (-v.y * 0.5 + 0.5) * renderer.domElement.clientHeight;
    const isHeadshot = (dmg >= 100);
    const num = document.createElement('div');
    Object.assign(num.style, {
      position: 'absolute',
      left: `${x - 20}px`,
      top: `${y - 30}px`,
      width: '40px',
      textAlign: 'center',
      fontSize: isHeadshot ? '24px' : '20px',
      fontWeight: 'bold',
      color: isHeadshot ? '#ff4040' : '#ffd870',
      textShadow: isHeadshot
        ? '0 0 8px #ff2020, 1px 1px 0 #000, -1px -1px 0 #000'
        : '0 0 6px #000, 1px 1px 0 #000, -1px -1px 0 #000',
      letterSpacing: '1px',
      pointerEvents: 'none',
      transform: 'translateY(0) scale(0.6)',
      opacity: '0',
      transition: 'transform 60ms ease-out, opacity 500ms ease-out',
      willChange: 'transform, opacity',
    });
    num.textContent = `+${dmg}`;
    if (isHeadshot) {
      // Two-line label: "HEADSHOT" + "+100"
      const wrap = document.createElement('div');
      Object.assign(wrap.style, {
        position: 'absolute',
        left: `${x - 50}px`,
        top: `${y - 60}px`,
        width: '100px',
        textAlign: 'center',
        fontSize: '11px',
        fontWeight: 'bold',
        color: '#ff4040',
        textShadow: '0 0 4px #ff2020, 1px 1px 0 #000',
        letterSpacing: '2px',
        pointerEvents: 'none',
        opacity: '0',
        transition: 'opacity 200ms ease-out',
      });
      wrap.textContent = 'HEADSHOT';
      el.hitLayer.appendChild(wrap);
      requestAnimationFrame(() => { wrap.style.opacity = '1'; });
      setTimeout(() => { wrap.style.opacity = '0'; }, 350);
      setTimeout(() => { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); }, 600);
    }
    el.hitLayer.appendChild(num);
    // pop-in
    requestAnimationFrame(() => {
      num.style.transform = 'translateY(-30px) scale(1.0)';
      num.style.opacity = '1';
    });
    // fade-out
    setTimeout(() => { num.style.opacity = '0'; }, 200);
    setTimeout(() => { if (num.parentNode) num.parentNode.removeChild(num); }, 700);
  }

  function onZombieKilled() {
    kills += 1;
    score += 100;
    if (el.killsText) el.killsText.textContent = String(kills);
    if (el.scoreText) el.scoreText.textContent = String(score);
    // round-14 physics: pickup-prompt banner shows +100 (kill
    // score) so the player sees an immediate score popup. The
    // banner text fades out in 0.6s on its own (we don't manually
    // dismiss).
    if (el.setPickupHint) {
      try { el.setPickupHint('+100 击杀', 'amt'); } catch (_) {}
    }
    // Round-2 design: also feed the recordKill stat (used by the death
    // overlay's subtext).
    if (typeof recordKill === 'function') recordKill();
    // Round-2 design P1-3: multi-kill announcement. We track the last 4
    // kill timestamps; if 2/3/4+ happen within a 2s window we pop a
    // "DOUBLE/TRIPLE/MEGA KILL!" big-screen overlay.
    const now = (typeof performance !== 'undefined') ? performance.now() : Date.now();
    multiKillStamps.push(now);
    // Drop entries older than 2s.
    while (multiKillStamps.length && now - multiKillStamps[0] > 2000) multiKillStamps.shift();
    if (multiKillStamps.length >= 4) {
      showMultiKill('MEGA KILL!  x4+', '#ff3080');
    } else if (multiKillStamps.length === 3) {
      showMultiKill('TRIPLE KILL!', '#ff8030');
    } else if (multiKillStamps.length === 2) {
      showMultiKill('DOUBLE KILL!', '#ffd870');
    }
  }

  // Reset the HUD's internal kill + score counters (module-scope vars).
  // Used by gamemode.resetGame() so a new playthrough starts at 0/0.
  function resetCounters() {
    kills = 0;
    score = 0;
    multiKillStamps.length = 0;
    if (el.killsText) el.killsText.textContent = '0';
    if (el.scoreText) el.scoreText.textContent = '0';
  }

  // Multi-kill announcement ring buffer.
  const multiKillStamps = [];
  function showMultiKill(text, color) {
    if (!el.root) return;
    const ann = document.createElement('div');
    Object.assign(ann.style, {
      position: 'absolute',
      left: '50%',
      top: '40%',
      transform: 'translate(-50%, -50%) scale(0.6)',
      padding: '14px 32px',
      background: 'rgba(0,0,0,0.7)',
      border: `2px solid ${color}`,
      borderRadius: '6px',
      color: color,
      fontSize: '32px',
      fontWeight: 'bold',
      letterSpacing: '4px',
      textShadow: `0 0 12px ${color}`,
      transition: 'transform 200ms ease-out, opacity 800ms ease-out',
      pointerEvents: 'none',
      zIndex: '1001',
      opacity: '0',
    });
    ann.textContent = text;
    el.root.appendChild(ann);
    requestAnimationFrame(() => {
      ann.style.transform = 'translate(-50%, -50%) scale(1.0)';
      ann.style.opacity = '1';
      setTimeout(() => { ann.style.opacity = '0'; }, 600);
      setTimeout(() => { if (ann.parentNode) ann.parentNode.removeChild(ann); }, 1400);
    });
  }

  function addKillFeed(text) {
    if (!el.feed) return;
    const row = document.createElement('div');
    Object.assign(row.style, {
      padding: '6px 14px',
      background: 'rgba(0,0,0,0.55)',
      border: '1px solid rgba(255,200,80,0.5)',
      borderRadius: '4px',
      color: '#ffd870',
      fontSize: '14px',
      letterSpacing: '1.5px',
      fontWeight: 'bold',
      transform: 'translateY(-10px)',
      opacity: '0',
      transition: 'transform 200ms ease-out, opacity 200ms ease-out',
    });
    row.textContent = text;
    el.feed.appendChild(row);
    requestAnimationFrame(() => {
      row.style.transform = 'translateY(0)';
      row.style.opacity = '1';
    });
    setTimeout(() => {
      row.style.opacity = '0';
      row.style.transform = 'translateY(-20px)';
    }, 1500);
    setTimeout(() => { if (row.parentNode) row.parentNode.removeChild(row); }, 1900);
  }

  function onReloadStart() {
    if (el.reloadBar) el.reloadBar.style.opacity = '1';
  }
  function onReloadComplete() {
    if (el.reloadBar) el.reloadBar.style.opacity = '0';
  }

  function onWeaponSwitch(weapon) {
    if (!el.weaponName) return;
    el.weaponName.textContent = `${weapon.icon || '·'} ${weapon.name}`;
    el.weaponName.style.transition = 'none';
    el.weaponName.style.color = '#ffffff';
    requestAnimationFrame(() => {
      el.weaponName.style.transition = 'color 600ms ease-out';
      el.weaponName.style.color = '#9fdcff';
    });
  }

  function showDamageFlash(amount = 1) {
    if (!el.dmg) return;
    el.dmg.style.transition = 'opacity 0ms';
    el.dmg.style.opacity = String(Math.min(1, 0.65 + amount * 0.1));   // round-5: 0.5 → 0.65
    requestAnimationFrame(() => {
      el.dmg.style.transition = 'opacity 380ms ease-out';
      el.dmg.style.opacity = '0';
    });
  }

  // Round-2 design P1-1: directional hit indicator. The attacker position
  // is projected to screen-space and a red arrow + blood spatter sprite
  // appears at the edge closest to that direction. Debounced to avoid
  // stacking on multi-zombie hits.
  let _lastHitIndicator = 0;
  function showHitIndicator(sourcePos, dmg) {
    if (!el.root) return;
    const now = (typeof performance !== 'undefined') ? performance.now() : Date.now();
    if (now - _lastHitIndicator < 80) return;   // 80ms debounce
    _lastHitIndicator = now;

    const camera = FG.camera;
    const renderer = FG.renderer;
    if (!camera || !renderer) return;

    // Determine screen position. If sourcePos is missing or behind the
    // camera, default to a centered "you're hit" indicator.
    let sx, sy, behind = false;
    if (sourcePos && sourcePos.clone) {
      const v = sourcePos.clone().project(camera);
      behind = (v.z > 1);
      const W = renderer.domElement.clientWidth;
      const H = renderer.domElement.clientHeight;
      sx = (v.x * 0.5 + 0.5) * W;
      sy = (-v.y * 0.5 + 0.5) * H;
    } else {
      sx = renderer.domElement.clientWidth  * 0.5;
      sy = renderer.domElement.clientHeight * 0.5;
    }

    // If behind camera, mirror the position so the arrow appears on the
    // opposite edge (i.e., "look that way" cue).
    if (behind) {
      sx = renderer.domElement.clientWidth  - sx;
      sy = renderer.domElement.clientHeight - sy;
    }

    // Clamp to a 60px margin so the arrow sits at the screen edge.
    const margin = 80;
    const W = renderer.domElement.clientWidth;
    const H = renderer.domElement.clientHeight;
    const cx = W / 2, cy = H / 2;
    const dx = sx - cx, dy = sy - cy;
    const len = Math.max(1, Math.hypot(dx, dy));
    const maxR = Math.min(W, H) / 2 - margin;
    if (len > maxR) {
      sx = cx + (dx / len) * maxR;
      sy = cy + (dy / len) * maxR;
    }

    // Arrow element — a 32×32 SVG arrow pointing toward (cx, cy) from (sx, sy).
    const angle = Math.atan2(cy - sy, cx - sx);
    const arrow = document.createElement('div');
    Object.assign(arrow.style, {
      position: 'absolute',
      left: (sx - 16) + 'px',
      top:  (sy - 16) + 'px',
      width: '32px',
      height: '32px',
      transform: `rotate(${angle}rad) scale(0.6)`,
      transformOrigin: 'center center',
      transition: 'transform 100ms ease-out, opacity 600ms ease-out',
      pointerEvents: 'none',
      zIndex: '1000',
      opacity: '1',
    });
    arrow.innerHTML = `<svg viewBox="0 0 32 32" width="32" height="32" xmlns="http://www.w3.org/2000/svg">
      <path d="M 4 16 L 24 16 M 18 10 L 26 16 L 18 22" fill="none" stroke="#ff4040" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
    el.root.appendChild(arrow);
    // Pop in, then fade out.
    requestAnimationFrame(() => {
      arrow.style.transform = `rotate(${angle}rad) scale(1.0)`;
      setTimeout(() => { arrow.style.opacity = '0'; }, 180);
      setTimeout(() => { if (arrow.parentNode) arrow.parentNode.removeChild(arrow); }, 800);
    });
  }

  function showOverlay(text, subtext) {
    if (!el.overlay) return;
    el.overlay.innerHTML = `
      <div style="font-size:42px; font-weight:bold; letter-spacing:4px; color:#fff;">${text}</div>
      ${subtext ? `<div style="font-size:16px; color:#c0c8d4;">${subtext}</div>` : ''}
      <button id="fps-restart" style="font-size:18px; padding:12px 30px; background:linear-gradient(180deg,#c81919,#7a0c0c); color:#fff; border:2px solid #ff5050; border-radius:6px; cursor:pointer; font-family:inherit; letter-spacing:2px;">再来一次</button>
    `;
    el.overlay.style.display = 'flex';
    el.overlay.querySelector('#fps-restart').addEventListener('click', () => location.reload());
  }

  // round-13 play-loop: dedicated victory overlay. Visually distinct
  // from the death overlay (green border + glow instead of red). The
  // text is the same "再来一次" button so the player can restart
  // without learning a new UI. gamemode.js calls this when the
  // 5-minute timer expires and the player is still alive.
  function showVictory(subtext) {
    if (!el.overlay) return;
    el.overlay.innerHTML = `
      <div style="font-size:46px; font-weight:bold; letter-spacing:6px; color:#b7ffb0; text-shadow:0 0 16px rgba(0,255,120,0.6);">任 务 完 成</div>
      ${subtext ? `<div style="font-size:16px; color:#cfe7c6;">${subtext}</div>` : ''}
      <button id="fps-restart" style="font-size:18px; padding:12px 30px; background:linear-gradient(180deg,#1f5b1f,#0d2b0d); color:#d6ffd6; border:2px solid #88ff88; border-radius:6px; cursor:pointer; font-family:inherit; letter-spacing:2px;">再来一次</button>
    `;
    el.overlay.style.display = 'flex';
    el.overlay.querySelector('#fps-restart').addEventListener('click', () => location.reload());
  }

  // round-13 play-loop: crosshair feedback on hit / headshot / empty-mag.
  // Weapons.js calls this with one of:
  //   'hit'   → body-shot landed  → 0.10s red flash + 1.3x scale
  //   'head'  → headshot landed   → 0.15s gold flash + 1.5x scale
  //   'empty' → dry-fire (mag=0)  → 0.30s red pulse (handled inside weapons.js)
  // We mutate the #fps-crosshair DOM (already created in init()) by
  // toggling two classes — fps-crosshair-hit and fps-crosshair-head —
  // whose CSS lives in index.html (round-13) and falls back to inline
  // styles here if the CSS class isn't defined.
  let _crosshairFlashTimer = null;
  function flashCrosshair(kind) {
    const cross = document.getElementById('fps-crosshair');
    if (!cross) return;
    // Clear any prior timeout so successive hits don't accumulate.
    if (_crosshairFlashTimer) {
      clearTimeout(_crosshairFlashTimer);
      _crosshairFlashTimer = null;
    }
    if (kind === 'hit') {
      cross.classList.remove('fps-crosshair-hit', 'fps-crosshair-head');
      // Force reflow so the class re-application restarts the animation.
      void cross.offsetWidth;
      cross.classList.add('fps-crosshair-hit');
      _crosshairFlashTimer = setTimeout(() => {
        cross.classList.remove('fps-crosshair-hit');
        _crosshairFlashTimer = null;
      }, 100);
    } else if (kind === 'head') {
      cross.classList.remove('fps-crosshair-hit', 'fps-crosshair-head');
      void cross.offsetWidth;
      cross.classList.add('fps-crosshair-head');
      _crosshairFlashTimer = setTimeout(() => {
        cross.classList.remove('fps-crosshair-head');
        _crosshairFlashTimer = null;
      }, 150);
    } else if (kind === 'empty') {
      // The dry-fire flash is owned by weapons.js (filter-based, 0.3s);
      // we keep an alias here so the test can call it via the same API.
      cross.classList.remove('fps-crosshair-hit', 'fps-crosshair-head');
      void cross.offsetWidth;
      cross.classList.add('fps-crosshair-hit');
      _crosshairFlashTimer = setTimeout(() => {
        cross.classList.remove('fps-crosshair-hit');
        _crosshairFlashTimer = null;
      }, 300);
    }
  }

  // round-13 play-loop: medkit pickup signal. Called by zombie.js's
  // updatePickups when the player walks onto a medkit mesh. We just
  // push a green floater into the kill feed so the player knows
  // their HP went up. (zombie.js also does the actual +30 HP.)
  //
  // round-14 physics: ALSO flash the #fps-pickup-hint banner with
  // "+N HP" (green "amt" style) AND spawn a red-cross sprite over
  // the medkit for 0.5s as a "picked up!" feedback. The red cross
  // is a tiny inline DOM div (no canvas / no asset) since we want
  // the test to be able to run without any asset pipeline.
  function onMedkitPickup(amount) {
    if (!el.feed) return;
    // round-14: pickup-hint banner with the heal amount.
    if (el.setPickupHint) {
      try { el.setPickupHint(`+${amount} HP 医疗包`, 'amt'); } catch (_) {}
    }
    // round-14: spawn a red-cross sprite floating above the player's
    // head for 0.5s. We re-use #fps-pickup-hint's banner with a
    // custom text — the spec calls for a "red cross sprite 0.5s"
    // and a centered text overlay, both of which are served by
    // our existing banner + an additional tiny inline div.
    const cross = document.createElement('div');
    Object.assign(cross.style, {
      position: 'fixed',
      left: '50%',
      top: '38%',
      transform: 'translate(-50%, -50%)',
      width: '40px',
      height: '40px',
      background: 'rgba(255,40,40,0.85)',
      border: '3px solid #ffffff',
      borderRadius: '6px',
      boxShadow: '0 0 14px rgba(255,40,40,0.8)',
      pointerEvents: 'none',
      opacity: '0',
      transition: 'opacity 80ms ease-out, transform 400ms ease-out',
      zIndex: '9',
    });
    // Two-bar cross: vertical + horizontal.
    const vbar = document.createElement('div');
    Object.assign(vbar.style, {
      position: 'absolute',
      left: '50%', top: '20%',
      width: '8px', height: '60%',
      transform: 'translateX(-50%)',
      background: '#ffffff',
      borderRadius: '2px',
    });
    const hbar = document.createElement('div');
    Object.assign(hbar.style, {
      position: 'absolute',
      left: '20%', top: '50%',
      width: '60%', height: '8px',
      transform: 'translateY(-50%)',
      background: '#ffffff',
      borderRadius: '2px',
    });
    cross.appendChild(vbar);
    cross.appendChild(hbar);
    (el.root || document.body).appendChild(cross);
    requestAnimationFrame(() => {
      cross.style.opacity = '1';
      cross.style.transform = 'translate(-50%, -70%) scale(1.1)';
    });
    setTimeout(() => { cross.style.opacity = '0'; }, 500);
    setTimeout(() => { if (cross.parentNode) cross.parentNode.removeChild(cross); }, 800);
    const row = document.createElement('div');
    Object.assign(row.style, {
      padding: '6px 14px',
      background: 'rgba(0,60,30,0.7)',
      border: '1px solid rgba(120,255,160,0.7)',
      borderRadius: '4px',
      color: '#a8ffc8',
      fontSize: '14px',
      letterSpacing: '1.5px',
      fontWeight: 'bold',
      transform: 'translateY(-10px)',
      opacity: '0',
      transition: 'transform 200ms ease-out, opacity 200ms ease-out',
    });
    row.textContent = `+${amount} HP 医疗包`;
    el.feed.appendChild(row);
    requestAnimationFrame(() => {
      row.style.transform = 'translateY(0)';
      row.style.opacity = '1';
    });
    setTimeout(() => {
      row.style.opacity = '0';
      row.style.transform = 'translateY(-20px)';
    }, 1500);
    setTimeout(() => { if (row.parentNode) row.parentNode.removeChild(row); }, 1900);
  }

  function setHPFromPlayer() {
    const p = FG.player;
    if (p && typeof p.hp === 'number' && typeof p.hpMax === 'number') {
      setPlayerHP(p.hp, p.hpMax);
    }
  }

  function setWave(text) {
    if (!el.wave) return;
    el.wave.textContent = `生化模式 · ${text}`;
    // Brief pop animation.
    el.wave.style.transition = 'none';
    el.wave.style.transform = 'scale(1.15)';
    requestAnimationFrame(() => {
      el.wave.style.transition = 'transform 400ms ease-out';
      el.wave.style.transform = 'scale(1)';
    });
  }

  // round-6 P0-1: setTimer(seconds) — update the "⏱ mm:ss" countdown
  function setTimer(seconds) {
    if (!el.timer) return;
    const total = Math.max(0, Math.ceil(seconds));
    const mm = String(Math.floor(total / 60)).padStart(1, '0');
    const ss = String(total % 60).padStart(2, '0');
    el.timer.textContent = `⏱ ${mm}:${ss}`;
  }

  // round-6 P0-1: setWaveIndex(current, total) — for future 5-wave system
  function setWaveIndex(current, total) {
    if (!el.wave) return;
    el.wave.textContent = `生化模式 · WAVE ${current} / ${total}`;
  }

  function update() {
    setHPFromPlayer();
    if (FG.currentWeapon) setWeapon(FG.currentWeapon);
    // round-14 plan-2: repaint the minimap every frame so it tracks
    // player movement + zombie positions in real time. Cheap (a single
    // 200x200 canvas + a few hundred arc/rect calls).
    try { tickMinimap(); } catch (_) { /* canvas may not be ready in tests */ }
  }

  // Expose.
  // Stats (round-2 design P2-4: track kills + survival time for the death
  // overlay subtext). Updated by the game loop in scene.js (call the
  // helper `hud.tickStats(dt)` each frame).
  const _stats = { kills: 0, timeSurvived: 0, _lastTick: 0 };
  function tickStats(dt) {
    _stats.timeSurvived += dt;
  }
  function recordKill() {
    _stats.kills += 1;
  }
  function resetStats() {
    _stats.kills = 0;
    _stats.timeSurvived = 0;
  }

  // -------------------------------------------------------------------------
  // ROUND-14 PLAN-2: minimap data registration + per-frame draw
  //
  //   setMinimap(mapData) — store the round-14 map data (regions, lamps,
  //   trees, barrels, pickables, helipad, warehouse, tunnel, stairs).  We
  //   don't redraw here; the next tickMinimap() call uses the latest data.
  //
  //   tickMinimap() — paint the minimap once.  Layers (back to front):
  //     1. dark green base (outdoor)
  //     2. main building footprint (dark grey)
  //     3. parking / grass / warehouse / helipad / tunnel rectangles
  //     4. stair shafts (small markers)
  //     5. street lamps (yellow dots)
  //     6. trees (green dots)
  //     7. oil barrels (orange dots)
  //     8. pickables (medkits white / ammo green / weapon drops gold)
  //     9. zombies (red dots)
  //    10. player (cyan dot + heading triangle)
  //    11. floor label "1F/2F/3F" (top-left, derived from player Y)
  //
  //   The minimap is centered on the player; 1 world meter = 1.8 px.
  // -------------------------------------------------------------------------
  let _minimapMapData = null;
  let _minimapCanvas = null;
  let _minimapCtx = null;

  function setMinimap(mapData) {
    _minimapMapData = mapData || null;
    if (!_minimapCanvas) {
      _minimapCanvas = document.getElementById('fps-minimap');
      if (_minimapCanvas) {
        _minimapCtx = _minimapCanvas.getContext('2d');
        // Position via CSS — top-right corner, semi-transparent.
        // We do this here (not in CSS) so the test harness can grab the
        // canvas by id without depending on a separate style block.
        Object.assign(_minimapCanvas.style, {
          position: 'fixed',
          top: '12px',
          right: '12px',
          width: '200px',
          height: '200px',
          background: 'rgba(0,0,0,0.55)',
          border: '1px solid rgba(120,200,120,0.5)',
          borderRadius: '4px',
          pointerEvents: 'none',
          zIndex: '998',
        });
      }
    }
  }

  function tickMinimap() {
    if (!_minimapCtx) {
      // Lazy init if setMinimap wasn't called (e.g. the test harness
      // pre-registers the canvas in HTML but gamemode hasn't run yet).
      setMinimap(null);
      if (!_minimapCtx) return;
    }
    const c = _minimapCtx;
    const cv = _minimapCanvas;
    const w = cv.width, h = cv.height;
    c.clearRect(0, 0, w, h);
    const p = (FG.player && FG.player.position) ? FG.player.position : null;
    if (!p) return;
    const scale = 1.8;
    const cx = w / 2, cy = h / 2;
    // World → minimap helper.  Z+ (forward / north) is up on the minimap,
    // X+ (right / east) is right.  Subtract player so the player is always
    // at the center.
    const wx = (x) => cx + (x - p.x) * scale;
    const wz = (z) => cy + (z - p.z) * scale;

    // 1) Base
    c.fillStyle = 'rgba(20,40,20,0.55)';
    c.fillRect(0, 0, w, h);

    // 2) Main building footprint (dark grey)
    if (_minimapMapData && _minimapMapData.building) {
      const b = _minimapMapData.building;
      c.fillStyle = 'rgba(50,55,60,0.85)';
      const bx0 = wx(b.minX), by0 = wz(b.minZ);
      const bw  = (b.maxX - b.minX) * scale;
      const bd  = (b.maxZ - b.minZ) * scale;
      c.fillRect(bx0, by0, bw, bd);
      c.strokeStyle = 'rgba(120,140,140,0.6)';
      c.lineWidth = 1;
      c.strokeRect(bx0, by0, bw, bd);
      // 2F / 3F (slightly lighter, offset by 0.6px for legibility)
      c.fillStyle = 'rgba(70,75,80,0.55)';
      c.fillRect(bx0 + 1, by0 + 1, bw - 2, bd - 2);
    }

    // 3) Parking / grass / warehouse / helipad / tunnel
    const md = _minimapMapData;
    if (md) {
      if (md.parking) _drawRect(c, wx, wz, scale, md.parking, 'rgba(40,40,40,0.6)');
      if (md.grass)   _drawRect(c, wx, wz, scale, md.grass,   'rgba(40,80,40,0.5)');
      if (md.warehouse) _drawRect(c, wx, wz, scale, md.warehouse, 'rgba(90,75,55,0.7)');
      if (md.helipad) {
        const h0 = md.helipad;
        c.beginPath();
        c.arc(wx(h0.cx), wz(h0.cz), h0.radius * scale, 0, Math.PI * 2);
        c.fillStyle = 'rgba(120,120,120,0.7)';
        c.fill();
        c.strokeStyle = 'rgba(220,220,220,0.8)';
        c.lineWidth = 1;
        c.stroke();
      }
      if (md.tunnel) {
        const t0 = md.tunnel;
        c.fillStyle = 'rgba(30,30,30,0.7)';
        c.fillRect(wx(t0.x - t0.w / 2), wz(t0.z - t0.d / 2), t0.w * scale, t0.d * scale);
      }
    }

    // 4) Stair shafts
    if (md && md.stairs) {
      c.fillStyle = 'rgba(180,140,80,0.85)';
      for (const s of md.stairs) {
        c.fillRect(wx(s.x - s.w / 2), wz(s.z - s.d / 2), s.w * scale, s.d * scale);
      }
    }

    // 5) Street lamps
    if (md && md.lamps) {
      c.fillStyle = '#ffe080';
      for (const l of md.lamps) {
        c.beginPath();
        c.arc(wx(l.x), wz(l.z), 1.4, 0, Math.PI * 2);
        c.fill();
      }
    }

    // 6) Trees
    if (md && md.trees) {
      c.fillStyle = '#5aa050';
      for (const t of md.trees) {
        c.beginPath();
        c.arc(wx(t.x), wz(t.z), 1.4, 0, Math.PI * 2);
        c.fill();
      }
    }

    // 7) Oil barrels
    if (md && md.barrels) {
      c.fillStyle = '#ff8c40';
      for (const b of md.barrels) {
        c.beginPath();
        c.arc(wx(b.x), wz(b.z), 1.6, 0, Math.PI * 2);
        c.fill();
      }
    }

    // 8) Pickables (medkits / ammo)
    if (md && md.pickables) {
      for (const pk of md.pickables) {
        const kind = (pk.userData && pk.userData.kind) || 'ammo';
        c.fillStyle = kind === 'medkit' ? '#ffffff' : '#88ff66';
        c.beginPath();
        c.arc(wx(pk.x), wz(pk.z), 1.6, 0, Math.PI * 2);
        c.fill();
      }
    }

    // 9) Zombies (red dots)
    const zs = FG.zombies || [];
    c.fillStyle = '#ff4040';
    for (const z of zs) {
      if (!z || !z.alive || !z.position) continue;
      const r = wx(z.position.x), c0 = wz(z.position.z);
      if (r < 0 || r > w || c0 < 0 || c0 > h) continue;
      c.beginPath();
      c.arc(r, c0, 2, 0, Math.PI * 2);
      c.fill();
    }

    // 10) Player (cyan + heading triangle)
    c.fillStyle = '#9fdcff';
    c.beginPath();
    c.arc(cx, cy, 3, 0, Math.PI * 2);
    c.fill();
    if (FG.camera) {
      try {
        const fwd = new (window.THREE || FG.THREE || function (x, y, z) { this.x = x; this.y = y; this.z = z; }).Vector3();
        FG.camera.getWorldDirection(fwd);
        c.strokeStyle = '#9fdcff';
        c.lineWidth = 1.5;
        c.beginPath();
        c.moveTo(cx, cy);
        c.lineTo(cx + fwd.x * 14, cy - fwd.z * 14);
        c.stroke();
      } catch (_) { /* camera not ready */ }
    }

    // 11) Floor label — derive from player Y
    let floorLabel = '1F';
    if (p.y >= 3) floorLabel = '2F';
    if (p.y >= 7) floorLabel = '3F';
    if (p.y >= 11) floorLabel = 'RF';
    c.fillStyle = 'rgba(180,220,180,0.85)';
    c.font = 'bold 14px Consolas, monospace';
    c.fillText(floorLabel, 6, 16);
  }

  // Internal helper for tickMinimap — paints a 2D rectangle in the
  // world-XZ plane onto the minimap canvas.  Clipped to canvas bounds.
  function _drawRect(c, wx, wz, scale, box, fill) {
    const x0 = wx(box.minX), y0 = wz(box.minZ);
    const w  = (box.maxX - box.minX) * scale;
    const h  = (box.maxZ - box.minZ) * scale;
    c.fillStyle = fill;
    c.fillRect(x0, y0, w, h);
  }

  FG.hud = {
    init, update, tick,
    setPlayerHP, setWeapon, updateAmmo, setWave, setTimer, setWaveIndex,
    onShotFired, onZombieHit, onZombieKilled,
    addKillFeed, showDamageFloat,        // round-10 fix-fire-feedback
    onReloadStart, onReloadComplete, onWeaponSwitch,
    showDamageFlash, showOverlay, showHitIndicator, showVictory,
    tickStats, recordKill, resetStats, resetCounters,
    // round-13 play-loop: new hooks for the full play-loop spec
    flashCrosshair, onMedkitPickup,
    // round-14 physics: pickup-prompt hint API. setPickupHint(text, kind)
    // flashes the banner for 0.6s; clearPickupHint() hides it. Used by
    // onZombieHit, showDamageFloat, onZombieKilled, onMedkitPickup and
    // the auto-eval in tick() (which shows "Press E to pick up X" when
    // near a weapon drop). drawMinimap is internal to init() and
    // triggered by its setInterval; tests can call it via the
    // minimap canvas's getContext hook if needed.
    setPickupHint, clearPickupHint,
    // round-14 plan-2: minimap data registration + per-frame draw.
    // gamemode.js calls setMinimap(FG.mapData) on boot; tickMinimap
    // is invoked from update() every frame.
    setMinimap, tickMinimap,
    _stats,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
