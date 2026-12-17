(function (global) {
  'use strict';

  const MC = (global.MarsColony = global.MarsColony || {});

  function createRNG(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function createDome(id, type, x, y) {
    const bp = MC.Config.BUILDINGS[type];
    return {
      id,
      type,
      x,
      y,
      radius: bp.radius,
      enabled: true,
      connected: type === 'hub',
      powered: true,
      efficiency: 1.0,
      pressure: 100,
      temperature: 20,
      integrity: 100,
      leaking: false,
      frozen: false,
      specialists: 0,
      ratesIn: {},
      ratesOut: {},
      missingInput: null,
      reserveNeeded: 0,
      starved: false,
      incubating: false,
      incubationProgress: 0,
      pulse: 0,
    };
  }

  function createExternal(id, type, x, y) {
    const bp = MC.Config.BUILDINGS[type];
    return {
      id,
      type,
      x,
      y,
      radius: bp.radius,
      connected: true,
      dust: 0,
      output: 0,
      spinAngle: 0,
    };
  }

  function createTunnel(id, fromId, toId, fromX, fromY, toX, toY) {
    const dx = toX - fromX;
    const dy = toY - fromY;
    const length = Math.hypot(dx, dy);
    return {
      id,
      fromId,
      toId,
      length,
      valveOpen: true,
      active: true,
      powerLoss: 0,
      heatLoss: 0,
      flowTypes: ['power', 'water'],
      particles: [],
    };
  }

  function createRobot(id, x, y) {
    return {
      id,
      name: `R-${String(id).padStart(2, '0')}`,
      level: 1,
      x,
      y,
      angle: 0,
      taskMode: 'auto', // 'auto' | 'ice' | 'rawMetal' | 'maintain'
      state: 'idle',
      targetId: null,
      targetType: null,
      targetX: x,
      targetY: y,
      cargoType: null, // 'ice' | 'rawMetal'
      cargoAmount: 0,
      trackTimer: 0,
      workProgress: 0,
    };
  }

  function createInitialState(seed = 2049) {
    const { WORLD } = MC.Config;
    const rng = createRNG(seed);
    const cx = WORLD.WIDTH / 2;
    const cy = WORLD.HEIGHT / 2;

    const craters = [];
    for (let i = 0; i < 42; i++) {
      const x = 120 + rng() * (WORLD.WIDTH - 240);
      const y = 120 + rng() * (WORLD.HEIGHT - 240);
      const r = 18 + rng() * 68;
      if (Math.hypot(x - cx, y - cy) < 160) continue;
      craters.push({ x, y, r, depth: 0.35 + rng() * 0.45 });
    }

    const deposits = [];
    let depId = 1;
    const spawnRing = (type, count, minDist, maxDist, amountMin, amountMax) => {
      for (let i = 0; i < count; i++) {
        const baseAngle = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.55;
        const dist = minDist + rng() * (maxDist - minDist);
        const x = Math.max(120, Math.min(WORLD.WIDTH - 120, cx + Math.cos(baseAngle) * dist));
        const y = Math.max(120, Math.min(WORLD.HEIGHT - 120, cy + Math.sin(baseAngle) * dist));
        const maxAmount = Math.round(amountMin + rng() * (amountMax - amountMin));
        deposits.push({
          id: depId++,
          type, // 'ice' | 'rawMetal'
          x,
          y,
          radius: 20 + rng() * 12,
          amount: maxAmount,
          maxAmount,
          seed: rng() * 100,
        });
      }
    };

    spawnRing('ice', 5, 220, 390, 300, 480);
    spawnRing('rawMetal', 5, 240, 410, 320, 520);
    spawnRing('ice', 7, 460, 760, 480, 800);
    spawnRing('rawMetal', 7, 480, 780, 500, 840);

    const hub = createDome(1, 'hub', cx, cy);
    hub.specialists = 1;
    const starterSolar1 = createExternal(1, 'solar', cx - 108, cy - 72);
    const starterSolar2 = createExternal(2, 'solar', cx - 122, cy - 18);
    const robot1 = createRobot(1, cx + 64, cy + 36);

    const zeroRes = () => ({
      power: 0,
      water: 0,
      food: 0,
      ice: 0,
      rawMetal: 0,
      metal: 0,
    });

    return {
      tick: 0,
      time: 0,
      paused: false,
      speed: 1,
      stage: 1,
      gameOver: false,
      gameOverReason: '',
      victory: false,
      crisis: {
        active: false,
        level: 'none', // 'none' | 'dying' | 'last_survivor'
        message: '',
      },

      resources: {
        power: 75,
        water: 50,
        food: 50,
        ice: 28,
        rawMetal: 30,
        metal: 64,
      },
      caps: {
        power: 100,
        water: 80,
        food: 80,
        ice: 100,
        rawMetal: 100,
        metal: 120,
      },
      netRates: zeroRes(),
      // Live colony-wide production & consumption telemetry (shown in Center Base card!)
      telemetry: {
        prod: zeroRes(),
        cons: zeroRes(),
        powerGen: 0,
        powerUse: 0,
        tunnelLoss: 0,
        popBirthRate: 0,
        popDeathRate: 0,
        activeIncubators: 0,
        nextBirthSec: null,
      },

      population: 1,
      embryos: 6,
      adultsBorn: 0,
      autoAssignCrew: false,

      env: {
        sol: 1,
        solProgress: 0.22,
        sunlight: 0.9,
        ambientTemp: -58,
        stormActive: false,
        stormIntensity: 0,
        stormTimer: 60,
      },

      nextId: { dome: 2, tunnel: 1, external: 3, robot: 2 },
      domes: [hub],
      tunnels: [],
      externals: [starterSolar1, starterSolar2],
      deposits,
      robots: [robot1],
      tracks: [],
      craters,

      upgrades: {
        cargo: 0,
        speed: 0,
        drill: 0,
        shield: 0,
      },

      alerts: [],
      nextAlertId: 1,
      leakCooldown: 70,
    };
  }

  MC.State = {
    createInitialState,
    createDome,
    createExternal,
    createTunnel,
    createRobot,
  };
})(window);
