# BIO-LAB · Containment Breach

A playable web FPS inspired by **Resident Evil / CrossFire Biohazard mode**, built end-to-end with vanilla HTML + Three.js (no build step, no framework).

> 🎮 **Live demo:** <https://biohazard.erapi0neer.xyz>

## Quick start

```bash
# Serve the static site (any static server works)
python -m http.server 8000 --bind 127.0.0.1
# Then open http://127.0.0.1:8000
```

That's it. The whole game ships as plain `index.html` + `src/*.js` modules + a few CDN scripts. Three.js 0.160.0 is loaded from `unpkg.com` via the importmap in `index.html` — no `npm install`, no webpack, no bundler.

## Controls

| Key | Action |
|---|---|
| **1** / **2** / **3** / **4** | Switch to primary / secondary / melee / grenade |
| **5–8** | Quick-swap (primary/secondary/melee/grenade) |
| **9** | Previous weapon |
| **Q** | Previous weapon |
| **V** | Knife (CF bind) |
| **R** | Reload |
| **G** | Switch to grenade (or throw if already on grenade) |
| **E** | Pick up nearby weapon drop |
| **Mouse left** | Fire / swing (hold for auto-fire) |
| **Space** | Jump |
| **Ctrl** | Crouch |
| **Shift** | Sprint |
| **Esc** | Release pointer lock |

## Game mode

A 5-minute biohazard survival loop on a 100×100m sandbox:

- **5s prep** → waves of zombies spawn every 12–15s
- **Survive 5 min** → victory screen
- **HP=0** → defeat screen
- **Weapons**: pistol / AK47 / M4A1 / shotgun / grenade / knife
- **Pickups**: weapon drops (E to grab), medkits, ammo
- **Tactics**: jump + crouch + 4-slot weapon inventory (1 primary + 1 secondary + always-knife + always-grenade)

## Project layout

```
.
├── index.html              # Entry point + importmap + minimap canvas
├── src/
│   ├── scene.js            # Three.js scene, world building, post-fx, lights
│   ├── player.js           # First-person controller (move / jump / crouch / sprint)
│   ├── zombie.js           # Zombie AI + spawn pool + spawn medkit drops
│   ├── weapons.js          # 6 weapons, raycaster, hit-flash, tracers, inventory
│   ├── hud.js              # DOM HUD (HP, ammo, crosshair, kill feed, minimap, banner)
│   ├── audio.js            # WebAudio SFX (shoot, hit, death, reload, grenade)
│   ├── gamemode.js         # Bio-mode orchestrator (5min victory, waves, pause)
│   └── effects/
│       └── post-fx.js      # Vignette + color-grade pass
├── tests/                  # Node.js smoke suites (~470 assertions)
│   ├── smoke-physics-14.mjs
│   ├── smoke-input.mjs
│   ├── smoke-gameplay.mjs
│   ├── smoke-combat-damage.mjs
│   ├── smoke-play-loop.mjs
│   ├── smoke-pipeline.mjs
│   ├── smoke-map-14.mjs
│   ├── smoke-scene-detail-14.mjs
│   ├── smoke-effects.mjs
│   ├── smoke-art-quality.mjs
│   ├── smoke-map.mjs
│   ├── smoke-weapon-balance.mjs
│   ├── smoke-crouch-and-start.mjs
│   ├── smoke-fire-fx.mjs
│   ├── smoke-lighting.mjs
│   ├── fixtures/scene.mjs
│   └── integration-check.mjs
└── README.md
```

## Running the smoke tests

The test files are pure Node.js (no test framework). Each one imports the
real `src/*.js` modules under a VM sandbox and asserts behavior:

```bash
node tests/smoke-physics-14.mjs    # 80 assertions: jump / recoil / pickup / inventory
node tests/smoke-input.mjs         # 29 assertions: jump + fire + lock
node tests/smoke-gameplay.mjs      # 64 assertions: full state machine
node tests/smoke-combat-damage.mjs # 8 assertions: damage routing
node tests/smoke-pipeline.mjs     # 32 assertions: module load order
```

(Each smoke test runs in <2s. Run them all with `Get-Process node | Stop-Process` between runs if you hit memory pressure on Windows.)

## Tech choices

- **Plain HTML + CDN Three.js** — zero build step, deploys to any static host
  (Vercel, GitHub Pages, S3, etc.)
- **ESM modules with importmap** — clean dependency graph, no bundler needed
- **BoxGeometry / CylinderGeometry / ConeGeometry / SphereGeometry / PlaneGeometry only** —
  no GLTF/glb assets, no textures from disk, every visual is procedurally generated
  with the renderer + canvas textures
- **window.FPSGame** namespace — module composition is a stable contract
  (player → zombieAI → weapons → hud) and the test fixtures pin the
  exact surface each module exposes via `FG.foo`

## Roadmap

The current build covers a full bio-mode loop with 3-floor building + outdoor
parking / grass / warehouse / helipad / tunnel, 4-slot weapon inventory,
real-time weapon drops + E-pickup, minimap, jump + crouch + sprint,
post-fx, and an end-to-end play test.

Next things on the list: ambient soundtrack, AI companion, more
weapon variety (crossbow, flamethrower), and the round-8 mystery
"黑色板子伸出墙外" cleanup.

## License

MIT — see [LICENSE](LICENSE).
