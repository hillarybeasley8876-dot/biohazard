// src/_smoke.js
// Standalone mock bootstrap. NOT part of the final game — used for testing
// the player and zombie modules in isolation, and to satisfy the
// "use window.FPSGame.scene/camera" contract when the real scene-rendering
// module isn't loaded yet.
//
// Loads Three.js from CDN via importmap, builds a minimal scene (floor, a
// few walls and boxes), creates the player, and starts a render loop that
// ticks player + zombie AI. This file is referenced by tests/standalone.html.
//
// Usage in browser:
//   <script type="importmap"> { "imports": { "three": "..." } } </script>
//   <script type="module" src="src/_smoke.js"></script>
import * as T from 'three';

(function () {
  'use strict';
  if (window.FPSGame && window.FPSGame._smokeBooted) return;

  function start() {
    if (!T) { console.error('[smoke] THREE missing'); return; }

    const renderer = new T.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio || 1);
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setClearColor(0x0a1410, 1);
    document.body.style.margin = '0';
    document.body.appendChild(renderer.domElement);

    const scene = new T.Scene();
    scene.fog = new T.Fog(0x0a1410, 12, 60);

    const camera = new T.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.05, 200);

    // Lights.
    const hemi = new T.HemisphereLight(0x88ffaa, 0x0a1410, 0.4);
    scene.add(hemi);
    const dir = new T.DirectionalLight(0xffeebb, 0.6);
    dir.position.set(8, 12, 6);
    scene.add(dir);

    // Floor.
    const floor = new T.Mesh(
      new T.PlaneGeometry(60, 60, 1, 1),
      new T.MeshStandardMaterial({ color: 0x1a2620, roughness: 0.95 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    // Mock walls / boxes (obstacles for the player and zombies).
    const obstacles = [];
    function addBox(x, y, z, w, h, d, color) {
      const m = new T.Mesh(
        new T.BoxGeometry(w, h, d),
        new T.MeshStandardMaterial({ color: color || 0x3a2a1a, roughness: 0.9 }),
      );
      m.position.set(x, y + h / 2, z);
      m.castShadow = true;
      m.receiveShadow = true;
      scene.add(m);
      obstacles.push(m);
      return m;
    }
    addBox( 0, 0, -25, 30, 4, 1, 0x2a1f1a);
    addBox( 0, 0,  25, 30, 4, 1, 0x2a1f1a);
    addBox(-25, 0,  0, 1, 4, 30, 0x2a1f1a);
    addBox( 25, 0,  0, 1, 4, 30, 0x2a1f1a);
    addBox( 0, 0,   0, 4, 2, 4, 0x5a4020);   // central crate
    addBox( 8, 0,   6, 2, 1.5, 2, 0x3a3020);
    addBox(-6, 0,  -6, 2, 1.5, 2, 0x3a3020);

    // Publish globals BEFORE loading player/zombie modules so they pick them up.
    window.FPSGame = window.FPSGame || {};
    window.FPSGame.scene = scene;
    window.FPSGame.camera = camera;
    window.FPSGame.renderer = renderer;
    window.FPSGame._smokeBooted = true;
    window.FPSGame._obstacles = obstacles;

    // Mock obstacles list used by the player for collision (and zombies for LOS).
    window.FPSGame._setObstacles = function () {
      if (window.FPSGame.player) window.FPSGame.player.obstacles = obstacles;
      window.FPSGame.zombieObstacles = obstacles;
    };

    // Spawn points for the zombie spawner.
    window.FPSGame.spawner = {
      active: true,
      interval: 6.0,
      t: 0,
      max: 10,
      points: [
        new T.Vector3( 10, 0, -10),
        new T.Vector3(-10, 0, -10),
        new T.Vector3( 10, 0,  10),
        new T.Vector3(-10, 0,  10),
        new T.Vector3(  0, 0,  18),
        new T.Vector3(  0, 0, -18),
      ],
    };
    window.FPSGame.patrolCenter = { x: 0, z: 0 };
    window.FPSGame.patrolRadius = 18;

    // Load player + zombie modules via dynamic script tags so they see the
    // globals we just published. They auto-init on next tick.
    function loadScript(src, cb) {
      const s = document.createElement('script');
      s.src = src;
      s.type = 'module';
      s.onload = cb;
      s.onerror = cb;
      document.head.appendChild(s);
    }
    loadScript('src/player.js', () => {
      loadScript('src/zombie.js', () => {
        // Push obstacles to player + zombie systems.
        window.FPSGame._setObstacles();
        // Spawn a couple of zombies manually for immediate visibility.
        if (window.FPSGame.spawnZombieAt) {
          window.FPSGame.spawnZombieAt(new T.Vector3( 4, 0, -4), 'normal');
          window.FPSGame.spawnZombieAt(new T.Vector3(-5, 0,  6), 'runner');
        }
      });
    });

    // Render loop.
    const clock = new T.Clock();
    function frame() {
      requestAnimationFrame(frame);
      const dt = Math.min(0.1, clock.getDelta());
      if (typeof window.FPSGame.update === 'function') window.FPSGame.update(dt);
      renderer.render(scene, camera);
    }
    frame();

    window.addEventListener('resize', () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
