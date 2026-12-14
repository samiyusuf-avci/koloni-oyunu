(function (global) {
  'use strict';

  const MC = (global.MarsColony = global.MarsColony || {});

  const SAVE_KEY = 'mars_colony_save_v2';

  function loadSavedGame(sim, renderer) {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      const ok = sim.deserialize(parsed.sim);
      if (ok && parsed.camera) {
        renderer.camera.x = parsed.camera.x;
        renderer.camera.y = parsed.camera.y;
        renderer.camera.zoom = parsed.camera.zoom;
      }
      return ok;
    } catch (_) {
      return false;
    }
  }

  function saveGame(sim, renderer) {
    try {
      if (sim.state.gameOver) return;
      const payload = {
        sim: sim.serialize(),
        camera: {
          x: renderer.camera.x,
          y: renderer.camera.y,
          zoom: renderer.camera.zoom,
        },
        savedAt: Date.now(),
      };
      localStorage.setItem(SAVE_KEY, JSON.stringify(payload));
    } catch (_) {
      // Ignore quota / storage errors silently
    }
  }

  function clearSavedGame() {
    try {
      localStorage.removeItem(SAVE_KEY);
    } catch (_) {}
  }

  function bootstrap() {
    const canvas = document.getElementById('game-canvas');
    const sim = new MC.Simulation(2049);
    const renderer = new MC.Renderer(canvas);

    // Restore previous colony automatically if present
    loadSavedGame(sim, renderer);

    const ui = new MC.UIController(sim, renderer, canvas);

    MC.saveNow = () => saveGame(sim, renderer);
    MC.clearSave = () => clearSavedGame();

    window.addEventListener('resize', () => renderer.resize());
    window.addEventListener('beforeunload', () => saveGame(sim, renderer));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') saveGame(sim, renderer);
    });

    const FIXED_DT = MC.Config.FIXED_DT;
    let accumulator = 0;
    let lastTime = performance.now();
    let hudTimer = 0;
    let saveTimer = 0;

    function loop(now) {
      const rawDt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;

      // Smooth keyboard camera panning (frame-rate independent)
      ui.updateCameraPan(rawDt);

      // Fixed-timestep simulation updates
      if (!sim.state.paused && !sim.state.gameOver) {
        accumulator += rawDt * sim.state.speed;
        let safetySteps = 0;
        while (accumulator >= FIXED_DT && safetySteps < 6) {
          sim.step(FIXED_DT);
          accumulator -= FIXED_DT;
          safetySteps += 1;
        }
      }

      // Render decoupled visual layer
      renderer.render(sim.state, sim, ui.uiState, rawDt);

      // Throttle DOM HUD updates to ~8 Hz for zero overhead
      hudTimer += rawDt;
      if (hudTimer >= 0.125) {
        hudTimer = 0;
        ui.updateHUD();
      }

      // Auto-save every 4 seconds
      saveTimer += rawDt;
      if (saveTimer >= 4.0) {
        saveTimer = 0;
        saveGame(sim, renderer);
      }

      requestAnimationFrame(loop);
    }

    ui.updateHUD();
    requestAnimationFrame(loop);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
})(window);
