(function (global) {
  'use strict';

  const MC = (global.MarsColony = global.MarsColony || {});

  class Simulation {
    constructor(seed) {
      this.state = MC.State.createInitialState(seed);
      this._shortageTimer = 0;
      this._crisisClearTimer = 0;
      this._crisisAlerted = false;
      this._lastSurvivorAlerted = false;
      this._recomputeCaps();
      this._updateNetwork();
    }

    reset(seed) {
      this.state = MC.State.createInitialState(seed || Math.floor(Math.random() * 99999));
      this._shortageTimer = 0;
      this._crisisClearTimer = 0;
      this._crisisAlerted = false;
      this._lastSurvivorAlerted = false;
      this._recomputeCaps();
      this._updateNetwork();
    }

    serialize() {
      return {
        version: 2,
        state: this.state,
        shortageTimer: this._shortageTimer || 0,
      };
    }

    deserialize(data) {
      if (
        !data ||
        data.version !== 2 ||
        !data.state ||
        !Array.isArray(data.state.domes) ||
        data.state.domes.length === 0 ||
        data.state.domes[0].type !== 'hub'
      ) {
        return false;
      }
      const base = MC.State.createInitialState(2049);
      const loaded = data.state;
      const loadedTel = loaded.telemetry || {};
      this.state = {
        ...base,
        ...loaded,
        speed: loaded.speed === 2 ? 2 : 1,
        paused: Boolean(loaded.paused),
        resources: { ...base.resources, ...(loaded.resources || {}) },
        caps: { ...base.caps, ...(loaded.caps || {}) },
        netRates: { ...base.netRates, ...(loaded.netRates || {}) },
        telemetry: {
          ...base.telemetry,
          ...loadedTel,
          prod: { ...base.telemetry.prod, ...(loadedTel.prod || {}) },
          cons: { ...base.telemetry.cons, ...(loadedTel.cons || {}) },
        },
        env: { ...base.env, ...(loaded.env || {}) },
        upgrades: { ...base.upgrades, ...(loaded.upgrades || {}) },
        nextId: { ...base.nextId, ...(loaded.nextId || {}) },
        crisis: { ...base.crisis, ...(loaded.crisis || {}) },
      };
      for (const d of this.state.domes) {
        if (d.missingInput === undefined) d.missingInput = null;
        if (!Number.isFinite(d.reserveNeeded)) d.reserveNeeded = 0;
        if (typeof d.starved !== 'boolean') d.starved = false;
        if (!d.ratesIn) d.ratesIn = {};
        if (!d.ratesOut) d.ratesOut = {};
      }
      for (const t of this.state.tunnels) {
        if (!Array.isArray(t.particles) || t.particles.length === 0) {
          this._initTunnelParticles(t);
        }
      }
      const maxRobotLvl = MC.Config.ROBOT_BASE.maxLevel || 10;
      const legacyUpg = loaded.upgrades || {};
      const legacyBonus = Math.round(
        ((legacyUpg.cargo || 0) + (legacyUpg.speed || 0) + (legacyUpg.drill || 0)) / 3
      );
      for (const bot of this.state.robots) {
        if (typeof bot.level !== 'number' || !Number.isFinite(bot.level) || bot.level < 1) {
          bot.level = Math.max(1, Math.min(maxRobotLvl, 1 + legacyBonus));
        } else {
          bot.level = Math.max(1, Math.min(maxRobotLvl, Math.floor(bot.level)));
        }
        if (!Number.isFinite(bot.cargoAmount) || bot.cargoAmount < 0) bot.cargoAmount = 0;
      }
      for (const k of Object.keys(this.state.resources)) {
        if (!Number.isFinite(this.state.resources[k])) {
          this.state.resources[k] = base.resources[k] || 0;
        }
      }
      for (const k of Object.keys(this.state.netRates)) {
        if (!Number.isFinite(this.state.netRates[k])) {
          this.state.netRates[k] = 0;
        }
      }
      const hub = this.state.domes[0];
      if (hub && hub.type === 'hub' && this.state.population >= 1 && (hub.specialists || 0) < 1) {
        hub.specialists = 1;
        this._trimSpecialistsToPopulation();
      }
      if (typeof this.state.autoAssignCrew !== 'boolean') {
        this.state.autoAssignCrew = false;
      }
      if (!this.canAutoAssignCrew()) {
        this.state.autoAssignCrew = false;
      }
      this._shortageTimer = data.shortageTimer || 0;
      this._crisisClearTimer = 0;
      this._crisisAlerted = false;
      this._lastSurvivorAlerted = false;
      this._recomputeCaps();
      this._updateNetwork();
      return true;
    }

    /* ============================================================
     * HELPER QUERIES
     * ============================================================ */

    getDome(id) {
      return this.state.domes.find((d) => d.id === id) || null;
    }

    getTunnel(id) {
      return this.state.tunnels.find((t) => t.id === id) || null;
    }

    getAssignedSpecialists() {
      return this.state.domes.reduce((sum, d) => sum + d.specialists, 0);
    }

    getIdleSpecialists() {
      return Math.max(0, this.state.population - this.getAssignedSpecialists());
    }

    getFabDiscount() {
      return 1;
    }

    getControlBonus() {
      const hub = this.state.domes[0];
      if (!hub || !hub.enabled) return 1;
      return Math.max(1, hub.specialists);
    }

    getPowerSpecialistBonus() {
      let maxSpecs = 0;
      for (const d of this.state.domes) {
        if (d.type === 'power' && d.connected && d.enabled && !d.frozen && d.pressure >= 20) {
          if (d.specialists > maxSpecs) maxSpecs = d.specialists;
        }
      }
      return {
        lossReduction: 1,
        outputBoost: Math.pow(2, maxSpecs),
      };
    }

    getTunnelCost(length) {
      const { TUNNEL } = MC.Config;
      const raw = Math.max(TUNNEL.MIN_METAL, Math.ceil((length / 100) * TUNNEL.METAL_PER_100PX));
      return Math.max(1, Math.round(raw * this.getFabDiscount()));
    }

    getBuildingCost(type) {
      const bp = MC.Config.BUILDINGS[type];
      if (!bp) return 0;
      const base = bp.buildCost.metal || 0;
      return Math.max(1, Math.round(base * this.getFabDiscount()));
    }

    getRobotCost() {
      const step = MC.Config.ROBOT_BASE.buildCostStep || 20;
      const count = Math.max(1, this.state.robots.length);
      const raw = step * count;
      return Math.max(step, Math.round(raw * this.getFabDiscount()));
    }

    getRobotUpgradeCost(bot) {
      const { ROBOT_BASE } = MC.Config;
      const baseCost = ROBOT_BASE.upgradeBaseCost || 10;
      const step = ROBOT_BASE.upgradeCostStep || 10;
      const lvl = Math.max(1, bot && Number.isFinite(bot.level) ? bot.level : 1);
      const raw = baseCost + (lvl - 1) * step;
      return Math.max(1, Math.round(raw * this.getFabDiscount()));
    }

    getRobotStats(bot) {
      const { ROBOT_BASE } = MC.Config;
      const maxLvl = ROBOT_BASE.maxLevel || 10;
      const lvl = Math.max(1, Math.min(maxLvl, bot && Number.isFinite(bot.level) ? bot.level : 1));
      const extra = lvl - 1;
      const controlBonus = this.getControlBonus();
      const speedMult = (1 + extra * (ROBOT_BASE.speedPerLevel || 0.12)) * controlBonus;
      const stormMult = this.state.env.stormActive ? Math.min(1, 0.6 + extra * 0.1) : 1.0;
      const workMult = 1 + extra * (ROBOT_BASE.minePerLevel || 0.18);
      return {
        level: lvl,
        moveSpeed: (ROBOT_BASE.speed || 68) * speedMult * stormMult,
        cargoMax: (ROBOT_BASE.cargoMax || 16) + extra * (ROBOT_BASE.cargoPerLevel || 4),
        mineRate: (ROBOT_BASE.mineRate || 4.2) * workMult,
        cleanRate: (ROBOT_BASE.cleanRate || 48) * workMult,
        repairRate: (ROBOT_BASE.repairRate || 30) * workMult,
      };
    }

    hasFabDome() {
      return this.state.domes.some(
        (d) => d.type === 'fab' && d.connected && d.enabled && !d.frozen && d.pressure >= 20
      );
    }

    findNearestDome(x, y, excludeId = null, connectedOnly = false) {
      let best = null;
      let bestDist = Infinity;
      for (const d of this.state.domes) {
        if (d.id === excludeId) continue;
        if (connectedOnly && !d.connected) continue;
        const dist = Math.hypot(d.x - x, d.y - y);
        if (dist < bestDist) {
          bestDist = dist;
          best = d;
        }
      }
      return { dome: best, dist: bestDist };
    }

    _pointToSegmentDist(px, py, ax, ay, bx, by) {
      const dx = bx - ax;
      const dy = by - ay;
      const lenSq = dx * dx + dy * dy;
      if (lenSq < 1e-6) return Math.hypot(px - ax, py - ay);
      const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
      return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
    }

    /* ============================================================
     * PLACEMENT & PLAYER ACTIONS
     * ============================================================ */

    canPlaceBuilding(type, x, y) {
      const { WORLD, BUILDINGS } = MC.Config;
      const bp = BUILDINGS[type];
      if (!bp) return { ok: false, reason: 'Geçersiz yapı' };

      if (x < 90 || x > WORLD.WIDTH - 90 || y < 90 || y > WORLD.HEIGHT - 90) {
        return { ok: false, reason: 'Harita dışı' };
      }

      for (const d of this.state.domes) {
        const minDist = bp.category === 'dome' ? WORLD.MIN_DOME_DIST : bp.radius + d.radius + 26;
        if (Math.hypot(d.x - x, d.y - y) < minDist) {
          return { ok: false, reason: 'Diğer kubbeye çok yakın' };
        }
      }
      for (const e of this.state.externals) {
        if (Math.hypot(e.x - x, e.y - y) < bp.radius + e.radius + 18) {
          return { ok: false, reason: 'Yapı çakışıyor' };
        }
      }
      for (const dep of this.state.deposits) {
        if (dep.amount > 0 && Math.hypot(dep.x - x, dep.y - y) < bp.radius + dep.radius + 10) {
          return { ok: false, reason: 'Kaynak yatağı üzerinde' };
        }
      }
      const hub = this.state.domes[0];
      if (hub && Math.hypot(x - hub.x, y - (hub.y - hub.radius - 22)) < bp.radius + 32) {
        return { ok: false, reason: 'Uzay mekiği alanı' };
      }
      for (const t of this.state.tunnels) {
        const a = this.getDome(t.fromId);
        const b = this.getDome(t.toId);
        if (!a || !b) continue;
        if (this._pointToSegmentDist(x, y, a.x, a.y, b.x, b.y) < bp.radius + 14) {
          return { ok: false, reason: 'Tünel hattı ile çakışıyor' };
        }
      }

      const nearest = this.findNearestDome(x, y);
      let autoTunnel = null;
      let totalCost = this.getBuildingCost(type);

      if (bp.category === 'dome') {
        if (!nearest.dome || nearest.dist > WORLD.MAX_TUNNEL_LENGTH) {
          return { ok: false, reason: 'Mevcut bir kubbeye yakın olmalı' };
        }
        autoTunnel = { from: nearest.dome, length: nearest.dist };
        totalCost += this.getTunnelCost(nearest.dist);
      } else {
        if (!nearest.dome || nearest.dist > 440) {
          return { ok: false, reason: 'Koloni güç ağına çok uzak' };
        }
      }

      if (this.state.resources.metal < totalCost) {
        return {
          ok: false,
          reason: `Yetersiz Metal (${totalCost} gerekli)`,
          cost: totalCost,
          autoTunnel,
        };
      }

      return { ok: true, cost: totalCost, autoTunnel };
    }

    buildBuilding(type, x, y) {
      const check = this.canPlaceBuilding(type, x, y);
      if (!check.ok) return { ok: false, reason: check.reason };

      const bp = MC.Config.BUILDINGS[type];
      this.state.resources.metal -= check.cost;

      if (bp.category === 'dome') {
        const id = this.state.nextId.dome++;
        const dome = MC.State.createDome(id, type, x, y);
        if (type === 'incubator' && (this.state.embryos > 0 || this.state.population >= 2)) {
          dome.incubating = true;
        }
        this.state.domes.push(dome);

        if (check.autoTunnel) {
          const from = check.autoTunnel.from;
          const tid = this.state.nextId.tunnel++;
          const tunnel = MC.State.createTunnel(tid, from.id, dome.id, from.x, from.y, dome.x, dome.y);
          this._initTunnelParticles(tunnel);
          this.state.tunnels.push(tunnel);
        }

        this._recomputeCaps();
        this._updateNetwork();
        if (this.state.autoAssignCrew && this.canAutoAssignCrew()) {
          this.autoAssignIdleSpecialists();
        }
        this._pushAlert('info', `${bp.name} kuruldu`, x, y);
        return { ok: true, entity: dome };
      } else {
        const id = this.state.nextId.external++;
        const ext = MC.State.createExternal(id, type, x, y);
        this.state.externals.push(ext);
        this._pushAlert('info', `${bp.name} kuruldu`, x, y);
        return { ok: true, entity: ext };
      }
    }

    canBuildTunnel(fromId, toId) {
      if (fromId === toId) return { ok: false, reason: 'Aynı kubbe' };
      const a = this.getDome(fromId);
      const b = this.getDome(toId);
      if (!a || !b) return { ok: false, reason: 'Kubbe bulunamadı' };

      const exists = this.state.tunnels.some(
        (t) => (t.fromId === fromId && t.toId === toId) || (t.fromId === toId && t.toId === fromId)
      );
      if (exists) return { ok: false, reason: 'Tünel zaten var' };

      const length = Math.hypot(b.x - a.x, b.y - a.y);
      if (length > MC.Config.WORLD.MAX_TUNNEL_LENGTH) {
        return { ok: false, reason: 'Tünel çok uzun' };
      }

      for (const d of this.state.domes) {
        if (d.id === fromId || d.id === toId) continue;
        if (this._pointToSegmentDist(d.x, d.y, a.x, a.y, b.x, b.y) < d.radius + 8) {
          return { ok: false, reason: 'Tünel başka bir kubbeden geçiyor' };
        }
      }

      const cost = this.getTunnelCost(length);
      if (this.state.resources.metal < cost) {
        return { ok: false, reason: `Yetersiz Metal (${cost} gerekli)`, cost, length };
      }

      return { ok: true, cost, length };
    }

    buildTunnel(fromId, toId) {
      const check = this.canBuildTunnel(fromId, toId);
      if (!check.ok) return check;
      const a = this.getDome(fromId);
      const b = this.getDome(toId);
      this.state.resources.metal -= check.cost;
      const tid = this.state.nextId.tunnel++;
      const tunnel = MC.State.createTunnel(tid, a.id, b.id, a.x, a.y, b.x, b.y);
      this._initTunnelParticles(tunnel);
      this.state.tunnels.push(tunnel);
      this._updateNetwork();
      return { ok: true, tunnel };
    }

    getDemolishRefund(type) {
      const bp = MC.Config.BUILDINGS[type];
      if (!bp || !bp.buildCost || !bp.buildCost.metal) return 0;
      return Math.max(1, Math.floor(bp.buildCost.metal * 0.5));
    }

    getTunnelDemolishRefund(length) {
      return Math.max(1, Math.floor(this.getTunnelCost(length) * 0.5));
    }

    getDomeDemolishRefund(domeId) {
      const dome = this.getDome(domeId);
      if (!dome || dome.type === 'hub') return 0;
      let refund = this.getDemolishRefund(dome.type);
      for (const t of this.state.tunnels) {
        if (t.fromId === domeId || t.toId === domeId) {
          refund += this.getTunnelDemolishRefund(t.length);
        }
      }
      return refund;
    }

    demolishDome(domeId) {
      const s = this.state;
      const idx = s.domes.findIndex((d) => d.id === domeId);
      if (idx === -1) return { ok: false, reason: 'Kubbe bulunamadı' };
      const dome = s.domes[idx];
      if (dome.type === 'hub') return { ok: false, reason: 'Merkez Üs yıkılamaz' };

      const bp = MC.Config.BUILDINGS[dome.type];
      let refund = this.getDemolishRefund(dome.type);

      // Remove attached tunnels and refund 50% of their metal cost
      const keptTunnels = [];
      for (const t of s.tunnels) {
        if (t.fromId === domeId || t.toId === domeId) {
          refund += this.getTunnelDemolishRefund(t.length);
        } else {
          keptTunnels.push(t);
        }
      }
      s.tunnels = keptTunnels;
      s.domes.splice(idx, 1);

      // Release any robot currently targeting this dome
      for (const bot of s.robots) {
        if (bot.targetType === 'dome' && bot.targetId === domeId) {
          bot.state = 'idle';
          bot.targetId = null;
          bot.targetType = null;
        }
      }

      this._recomputeCaps();
      s.resources.metal = Math.min(s.caps.metal, s.resources.metal + refund);
      for (const key of Object.keys(s.resources)) {
        if (s.caps[key] !== undefined) {
          s.resources[key] = Math.min(s.caps[key], s.resources[key]);
        }
      }
      this._updateNetwork();
      if (s.autoAssignCrew && this.canAutoAssignCrew()) {
        this.autoAssignIdleSpecialists();
      }
      this._pushAlert('warn', `${bp.name} yıkıldı (+${refund} Metal)`, dome.x, dome.y);
      if (MC.saveNow) MC.saveNow();
      return { ok: true, refund };
    }

    demolishExternal(extId) {
      const s = this.state;
      const idx = s.externals.findIndex((e) => e.id === extId);
      if (idx === -1) return { ok: false, reason: 'Yapı bulunamadı' };
      const ext = s.externals[idx];
      const bp = MC.Config.BUILDINGS[ext.type];
      const refund = this.getDemolishRefund(ext.type);

      s.externals.splice(idx, 1);
      for (const bot of s.robots) {
        if (bot.targetType === 'external' && bot.targetId === extId) {
          bot.state = 'idle';
          bot.targetId = null;
          bot.targetType = null;
        }
      }

      s.resources.metal = Math.min(s.caps.metal, s.resources.metal + refund);
      this._pushAlert('warn', `${bp.name} söküldü (+${refund} Metal)`, ext.x, ext.y);
      if (MC.saveNow) MC.saveNow();
      return { ok: true, refund };
    }

    demolishTunnel(tunnelId) {
      const s = this.state;
      const idx = s.tunnels.findIndex((t) => t.id === tunnelId);
      if (idx === -1) return { ok: false, reason: 'Tünel bulunamadı' };
      const t = s.tunnels[idx];
      const a = this.getDome(t.fromId);
      const b = this.getDome(t.toId);
      const refund = this.getTunnelDemolishRefund(t.length);

      s.tunnels.splice(idx, 1);
      s.resources.metal = Math.min(s.caps.metal, s.resources.metal + refund);
      this._updateNetwork();
      if (a && b) {
        this._pushAlert('warn', `Tünel kaldırıldı (+${refund} Metal)`, (a.x + b.x) / 2, (a.y + b.y) / 2);
      }
      if (MC.saveNow) MC.saveNow();
      return { ok: true, refund };
    }

    toggleValve(tunnelId) {
      const t = this.getTunnel(tunnelId);
      if (!t) return false;
      t.valveOpen = !t.valveOpen;
      this._updateNetwork();
      const a = this.getDome(t.fromId);
      const b = this.getDome(t.toId);
      if (a && b) {
        this._pushAlert(
          t.valveOpen ? 'info' : 'warn',
          t.valveOpen ? 'Valf açıldı' : 'Valf kapatıldı (İzole)',
          (a.x + b.x) / 2,
          (a.y + b.y) / 2
        );
      }
      return true;
    }

    toggleDomeEnabled(domeId) {
      const d = this.getDome(domeId);
      if (!d || d.type === 'hub') return false;
      d.enabled = !d.enabled;
      return true;
    }

    toggleIncubation(domeId) {
      const d = this.getDome(domeId);
      if (!d || d.type !== 'incubator') return false;
      d.incubating = !d.incubating;
      return true;
    }

    repairDome(domeId) {
      const d = this.getDome(domeId);
      if (!d || (!d.leaking && d.integrity >= 100)) return false;
      const cost = 3;
      if (this.state.resources.metal < cost) return false;
      this.state.resources.metal -= cost;
      d.integrity = 100;
      d.leaking = false;
      this._pushAlert('good', 'Sızıntı onarıldı', d.x, d.y);
      return true;
    }

    assignSpecialist(domeId, delta) {
      const d = this.getDome(domeId);
      if (!d) return false;
      const bp = MC.Config.BUILDINGS[d.type];
      if (delta > 0) {
        if (this.getIdleSpecialists() <= 0 || d.specialists >= bp.maxSpecialists) return false;
        d.specialists += 1;
        return true;
      } else if (delta < 0) {
        const minSpec = bp.minSpecialists || 0;
        if (d.specialists <= minSpec) return false;
        d.specialists -= 1;
        if (d.type === 'hub' && !this.canAutoAssignCrew()) {
          this.state.autoAssignCrew = false;
        }
        return true;
      }
      return false;
    }

    canAutoAssignCrew() {
      const hub = this.state.domes[0];
      if (!hub || hub.type !== 'hub') return false;
      const maxSpec = MC.Config.BUILDINGS.hub.maxSpecialists || 5;
      return hub.specialists >= maxSpec;
    }

    toggleAutoAssignCrew() {
      if (!this.canAutoAssignCrew()) {
        this.state.autoAssignCrew = false;
        return { ok: false, assigned: 0 };
      }
      this.state.autoAssignCrew = !this.state.autoAssignCrew;
      let assigned = 0;
      if (this.state.autoAssignCrew) {
        assigned = this.autoAssignIdleSpecialists();
      }
      const hub = this.state.domes[0];
      if (hub) {
        const msg = this.state.autoAssignCrew
          ? assigned > 0
            ? `Oto Görevlendirme açık (${assigned} görevli atandı)`
            : 'Oto Görevlendirme açık'
          : 'Oto Görevlendirme kapatıldı';
        this._pushAlert('info', msg, hub.x, hub.y);
      }
      return { ok: true, enabled: this.state.autoAssignCrew, assigned };
    }

    autoAssignIdleSpecialists() {
      if (!this.canAutoAssignCrew()) return 0;
      const s = this.state;
      const { BUILDINGS } = MC.Config;

      const powerNet = (s.telemetry.powerGen || 0) - (s.telemetry.powerUse || 0);
      const waterNet = (s.telemetry.prod.water || 0) - (s.telemetry.cons.water || 0);
      const foodNet = (s.telemetry.prod.food || 0) - (s.telemetry.cons.food || 0);
      const powerRatio = s.resources.power / Math.max(1, s.caps.power);
      const waterRatio = s.resources.water / Math.max(1, s.caps.water);
      const foodRatio = s.resources.food / Math.max(1, s.caps.food);
      const metalRatio = s.resources.metal / Math.max(1, s.caps.metal);

      const typeBaseScore = {
        power:
          powerNet < -0.1 || powerRatio < 0.25
            ? 1100 + Math.abs(Math.min(0, powerNet)) * 10 + (1 - powerRatio) * 200
            : powerRatio >= 0.95 && powerNet > 5
            ? 120
            : 350 + (1 - powerRatio) * 120,
        water:
          waterNet < -0.05 || waterRatio < 0.25
            ? 1050 + Math.abs(Math.min(0, waterNet)) * 20 + (1 - waterRatio) * 200
            : 420 + (1 - waterRatio) * 150,
        farm:
          foodNet < -0.05 || foodRatio < 0.25
            ? 1000 + Math.abs(Math.min(0, foodNet)) * 20 + (1 - foodRatio) * 200
            : 400 + (1 - foodRatio) * 150,
        fab:
          metalRatio < 0.3
            ? 500 + (1 - metalRatio) * 150
            : metalRatio >= 0.98
            ? 100
            : 300 + (1 - metalRatio) * 100,
        incubator: waterNet >= 0 && foodNet >= 0 ? 250 : 50,
      };

      let assigned = 0;
      while (this.getIdleSpecialists() > 0) {
        let bestDome = null;
        let bestScore = -Infinity;

        for (const d of s.domes) {
          if (d.type === 'hub') continue;
          if (!d.connected || !d.enabled || d.frozen) continue;
          const bp = BUILDINGS[d.type];
          if (!bp || d.specialists >= bp.maxSpecialists) continue;
          if (d.type === 'incubator' && !d.incubating) continue;

          const base = typeBaseScore[d.type] ?? 100;
          const score = base - d.specialists * 15 - (d.missingInput ? 80 : 0);
          if (score > bestScore) {
            bestScore = score;
            bestDome = d;
          }
        }

        if (!bestDome) break;
        bestDome.specialists += 1;
        assigned += 1;
      }

      return assigned;
    }

    setRobotTask(robotId, taskMode) {
      const r = this.state.robots.find((bot) => bot.id === robotId);
      if (!r || !MC.Config.ROBOT_TASKS[taskMode]) return false;
      r.taskMode = taskMode;
      if (r.state !== 'returning') {
        const hub = this.state.domes[0];
        if (r.cargoAmount > 0 && r.cargoType && taskMode !== r.cargoType && hub) {
          this._sendBotToHub(r, hub);
        } else {
          r.state = 'idle';
          r.targetId = null;
          r.targetType = null;
        }
      }
      return true;
    }

    upgradeRobot(robotId) {
      if (!this.hasFabDome()) return { ok: false, reason: 'Aktif Metal İşleme kubbesi gerekli' };
      const bot = this.state.robots.find((b) => b.id === robotId);
      if (!bot) return { ok: false, reason: 'Robot bulunamadı' };
      const maxLvl = MC.Config.ROBOT_BASE.maxLevel || 10;
      const curLvl = Number.isFinite(bot.level) ? bot.level : 1;
      if (curLvl >= maxLvl) return { ok: false, reason: 'Maksimum seviye' };
      const cost = this.getRobotUpgradeCost(bot);
      if (!Number.isFinite(cost) || this.state.resources.metal < cost) {
        return { ok: false, reason: `Yetersiz Metal (${cost} gerekli)` };
      }
      this.state.resources.metal -= cost;
      bot.level = curLvl + 1;
      this._pushAlert('good', `${bot.name} Sv.${bot.level} oldu!`, bot.x, bot.y);
      return { ok: true, robot: bot };
    }

    buildRobot() {
      if (!this.hasFabDome()) return { ok: false, reason: 'Aktif Metal İşleme kubbesi gerekli' };
      const maxBots = MC.Config.ROBOT_BASE.maxRobots || 10;
      if (this.state.robots.length >= maxBots) {
        return { ok: false, reason: 'Maksimum robot sayısına ulaşıldı' };
      }
      const cost = this.getRobotCost();
      if (!Number.isFinite(cost) || this.state.resources.metal < cost) {
        return { ok: false, reason: `Yetersiz Metal (${cost} gerekli)` };
      }
      this.state.resources.metal -= cost;
      const hub = this.state.domes[0];
      const angle = Math.random() * Math.PI * 2;
      const id = this.state.nextId.robot++;
      const bot = MC.State.createRobot(id, hub.x + Math.cos(angle) * 62, hub.y + Math.sin(angle) * 62);
      this.state.robots.push(bot);
      this._pushAlert('good', `Yeni Robot ${bot.name} üretildi`, hub.x, hub.y);
      return { ok: true, robot: bot };
    }

    /* ============================================================
     * FIXED TIMESTEP UPDATE
     * ============================================================ */

    step(dt) {
      const s = this.state;
      if (s.paused || s.gameOver) return;

      s.tick += 1;
      s.time += dt;

      const prevRes = { ...s.resources };
      // Reset per-tick global telemetry accumulators
      const prod = { power: 0, water: 0, food: 0, ice: 0, rawMetal: 0, metal: 0 };
      const cons = { power: 0, water: 0, food: 0, ice: 0, rawMetal: 0, metal: 0 };

      this._updateEnvironment(dt);
      this._updateNetwork();
      this._updatePressureAndLeaks(dt, cons);
      this._updatePowerAndThermals(dt, prod, cons);
      this._updateDomeProduction(dt, prod, cons);
      this._updateColonists(dt, cons);
      this._updateTunnels(dt);
      this._updateRobots(dt);
      this._replenishDepositsIfLow();
      this._updateTracksAndAlerts(dt);
      this._updateStagesAndEndState();

      s.telemetry.prod = prod;
      s.telemetry.cons = cons;

      // Compute net rates BEFORE clamping so 0/cap doesn't zero out trends or failure checks
      for (const key of Object.keys(s.resources)) {
        const rawInstantRate = (s.resources[key] - prevRes[key]) / dt;
        s.netRates[key] = s.netRates[key] * 0.85 + rawInstantRate * 0.15;
        s.resources[key] = Math.max(0, Math.min(s.caps[key], s.resources[key]));
      }

      this._checkSurvivalFailure(dt);
    }

    _recomputeCaps() {
      const s = this.state;
      const caps = {
        power: 0,
        water: 0,
        food: 0,
        ice: 100,
        rawMetal: 100,
        metal: 100,
      };
      for (const d of s.domes) {
        const bp = MC.Config.BUILDINGS[d.type];
        if (!bp.storage) continue;
        for (const [k, v] of Object.entries(bp.storage)) {
          caps[k] = (caps[k] || 0) + v;
        }
      }
      s.caps = caps;
    }

    _updateEnvironment(dt) {
      const { WORLD } = MC.Config;
      const env = this.state.env;

      env.solProgress += dt / WORLD.SOL_DURATION;
      if (env.solProgress >= 1) {
        env.solProgress -= 1;
        env.sol += 1;
      }

      const rawSun = Math.sin(env.solProgress * Math.PI * 2);
      env.sunlight = Math.max(0, rawSun);
      env.ambientTemp = WORLD.NIGHT_TEMP + (WORLD.DAY_TEMP - WORLD.NIGHT_TEMP) * env.sunlight;

      env.stormTimer -= dt;
      if (!env.stormActive && env.stormTimer <= 0) {
        env.stormActive = true;
        env.stormTimer = WORLD.STORM_DURATION;
        const hub = this.state.domes[0];
        this._pushAlert('warn', 'Toz Fırtınası başladı!', hub.x, hub.y - 60);
      } else if (env.stormActive && env.stormTimer <= 0) {
        env.stormActive = false;
        env.stormTimer =
          WORLD.STORM_MIN_INTERVAL +
          Math.random() * (WORLD.STORM_MAX_INTERVAL - WORLD.STORM_MIN_INTERVAL);
        const hub = this.state.domes[0];
        this._pushAlert('info', 'Toz Fırtınası dindi', hub.x, hub.y - 60);
      }

      const targetIntensity = env.stormActive ? 1 : 0;
      env.stormIntensity += (targetIntensity - env.stormIntensity) * Math.min(1, dt * 0.9);

      for (const ext of this.state.externals) {
        if (ext.type === 'solar') {
          const dustRate = env.stormActive ? 2.6 * env.stormIntensity : 0.08;
          ext.dust = Math.min(95, ext.dust + dustRate * dt);
        } else if (ext.type === 'wind') {
          const spinSpeed = 1.8 + env.stormIntensity * 4.5;
          ext.spinAngle = (ext.spinAngle + spinSpeed * dt) % (Math.PI * 2);
        }
      }
    }

    _updateNetwork() {
      const s = this.state;
      for (const d of s.domes) d.connected = false;
      const hub = s.domes[0];
      if (!hub) return;

      const adj = new Map();
      for (const d of s.domes) adj.set(d.id, []);
      for (const t of s.tunnels) {
        if (t.valveOpen) {
          if (adj.has(t.fromId)) adj.get(t.fromId).push(t.toId);
          if (adj.has(t.toId)) adj.get(t.toId).push(t.fromId);
        }
      }

      const queue = [hub.id];
      hub.connected = true;
      while (queue.length > 0) {
        const cur = queue.shift();
        for (const nxt of adj.get(cur) || []) {
          const dome = this.getDome(nxt);
          if (dome && !dome.connected) {
            dome.connected = true;
            queue.push(nxt);
          }
        }
      }

      for (const t of s.tunnels) {
        const a = this.getDome(t.fromId);
        const b = this.getDome(t.toId);
        t.active = Boolean(t.valveOpen && a && b && a.connected && b.connected);
        t.powerLoss = 0;
        t.heatLoss = 0;

        const types = new Set(['power']);
        if (a && b) {
          const pair = [a.type, b.type];
          if (pair.includes('water')) types.add('water');
          if (pair.includes('farm')) {
            types.add('water');
            types.add('food');
          }
          if (pair.includes('fab')) {
            types.add('rawMetal');
            types.add('metal');
          }
          if (pair.includes('incubator')) {
            types.add('water');
            types.add('food');
          }
        }
        t.flowTypes = Array.from(types);
      }
    }

    _updatePressureAndLeaks(dt, cons) {
      const s = this.state;

      s.leakCooldown -= dt;
      if (s.leakCooldown <= 0 && s.domes.length >= 3) {
        const candidates = s.domes.filter((d) => d.type !== 'hub' && !d.leaking);
        if (candidates.length > 0 && (s.env.stormActive || candidates.some((d) => d.frozen))) {
          const victim = candidates[Math.floor(Math.random() * candidates.length)];
          victim.leaking = true;
          victim.integrity = 45;
          s.leakCooldown = 85 + Math.random() * 60;
          this._pushAlert('danger', 'Basınç sızıntısı! Valfi kapat veya onar', victim.x, victim.y);
        } else {
          s.leakCooldown = 25;
        }
      }

      let connectedLeaks = 0;
      for (const d of s.domes) {
        if (d.leaking && d.connected) connectedLeaks += 1;
      }

      if (connectedLeaks > 0) {
        const leakWaterRate = connectedLeaks * 0.7;
        s.resources.water = Math.max(0, s.resources.water - leakWaterRate * dt);
        if (cons) cons.water = (cons.water || 0) + leakWaterRate;
      }

      for (const d of s.domes) {
        if (d.leaking) {
          d.pressure = Math.max(0, d.pressure - 6.5 * dt);
        } else if (d.connected && connectedLeaks > 0) {
          d.pressure = Math.max(15, d.pressure - connectedLeaks * 2.2 * dt);
        } else if (d.connected && s.resources.water > 0.5) {
          d.pressure = Math.min(100, d.pressure + 8.0 * dt);
        } else if (!d.connected) {
          d.pressure = Math.max(0, d.pressure - 0.35 * dt);
        }
      }
    }

    _updatePowerAndThermals(dt, prod, cons) {
      const s = this.state;
      const { BUILDINGS, WORLD } = MC.Config;
      const env = s.env;
      const powerSpec = this.getPowerSpecialistBonus();

      let totalPowerGen = 0;
      for (const ext of s.externals) {
        const bp = BUILDINGS[ext.type];
        const nearestConn = this.findNearestDome(ext.x, ext.y, null, true);
        ext.connected = Boolean(nearestConn.dome && nearestConn.dist <= 440);
        if (!ext.connected) {
          ext.output = 0;
          continue;
        }
        if (ext.type === 'solar') {
          const dustFactor = 1 - ext.dust / 100;
          const stormFactor = 1 - env.stormIntensity * 0.52;
          ext.output = bp.maxPowerOut * env.sunlight * dustFactor * stormFactor * powerSpec.outputBoost;
        } else if (ext.type === 'wind') {
          ext.output =
            (bp.basePowerOut + (bp.stormPowerOut - bp.basePowerOut) * env.stormIntensity) *
            powerSpec.outputBoost;
        }
        totalPowerGen += ext.output;
      }

      for (const d of s.domes) {
        if (d.type === 'power' && d.connected && d.enabled && !d.frozen && d.pressure >= 20) {
          totalPowerGen += BUILDINGS.power.io.out.power * Math.pow(2, d.specialists);
        }
      }

      let tunnelPowerLoss = 0;
      for (const t of s.tunnels) {
        if (t.active) tunnelPowerLoss += t.powerLoss;
      }

      const coldFactor = Math.max(0.4, (WORLD.TARGET_DOME_TEMP - env.ambientTemp) / 95);
      let domePowerDemand = 0;
      let heatPowerDemand = 0;
      const canIncubate = s.embryos > 0 || s.population >= 2;

      for (const d of s.domes) {
        const bp = BUILDINGS[d.type];
        if (!d.connected || !d.enabled) continue;
        const isIncubatorStandby = d.type === 'incubator' && (!d.incubating || !canIncubate);
        const isStarvedStandby = Boolean(d.starved);
        const powerFactor = isIncubatorStandby || isStarvedStandby ? 0.25 : 1.0;
        domePowerDemand += (bp.basePowerUse || 0) * powerFactor;
        heatPowerDemand += (bp.heatNeed || 1) * coldFactor * 0.50;
      }

      const totalDemand = domePowerDemand + heatPowerDemand + tunnelPowerLoss;
      prod.power = totalPowerGen;
      cons.power = totalDemand;
      s.telemetry.powerGen = totalPowerGen;
      s.telemetry.powerUse = totalDemand;
      s.telemetry.tunnelLoss = tunnelPowerLoss;

      const availableBattery = s.resources.power + totalPowerGen * dt;
      let powerRatio = 1.0;
      if (availableBattery >= totalDemand * dt) {
        s.resources.power += (totalPowerGen - totalDemand) * dt;
      } else {
        powerRatio = totalDemand > 0 ? Math.max(0, availableBattery / (totalDemand * dt)) : 1;
        s.resources.power = 0;
      }

      for (const d of s.domes) {
        let localHeatLoss = 0;
        for (const t of s.tunnels) {
          if (t.active && (t.fromId === d.id || t.toId === d.id)) {
            localHeatLoss += t.heatLoss;
          }
        }

        const heaterActive = d.connected && d.enabled && powerRatio > 0.35;
        if (heaterActive) {
          const targetT = WORLD.TARGET_DOME_TEMP - Math.min(8, localHeatLoss * 5.0);
          d.temperature += (targetT - d.temperature) * Math.min(1, dt * 0.45);
        } else {
          const coolRate = 0.08 + localHeatLoss * 0.05;
          d.temperature += (env.ambientTemp - d.temperature) * Math.min(1, dt * coolRate);
        }

        d.frozen = d.temperature < WORLD.FREEZE_TEMP;
        d.powered = d.connected && d.enabled && powerRatio > 0.15;
        d.pulse = (d.pulse + dt * (d.powered ? 1.8 : 0.4)) % (Math.PI * 2);

        if (!d.connected || !d.enabled || d.frozen || d.pressure < 20) {
          d.efficiency = 0;
        } else {
          const pFactor = Math.min(1, d.pressure / 75);
          const tFactor = d.temperature >= 12 ? 1 : Math.max(0.25, d.temperature / 12);
          d.efficiency = powerRatio * pFactor * tFactor;
        }
      }
    }

    _updateDomeProduction(dt, prod, cons) {
      const s = this.state;
      const { BUILDINGS, COLONIST_RATES } = MC.Config;

      // Pass 1: fair resource sharing across active domes (essential domes & colonists have priority over incubators)
      const coreDemand = {};
      const incDemand = {};
      const incRatePerSec = {};
      const canIncubate = s.embryos > 0 || s.population >= 2;
      for (const d of s.domes) {
        d.ratesIn = {};
        d.ratesOut = {};
        d.missingInput = null;
        d.reserveNeeded = 0;
        d.starved = false;
        if (d.efficiency <= 0) continue;
        if (d.type === 'incubator' && (!d.incubating || !canIncubate)) continue;
        const inputs = BUILDINGS[d.type].io.in || {};
        const bucket = d.type === 'incubator' ? incDemand : coreDemand;
        for (const [res, rate] of Object.entries(inputs)) {
          if (res === 'power') continue;
          bucket[res] = (bucket[res] || 0) + rate * d.efficiency * dt;
          if (d.type === 'incubator') {
            incRatePerSec[res] = (incRatePerSec[res] || 0) + rate * d.efficiency;
          }
        }
      }

      const coreShareRatio = {};
      for (const [res, demand] of Object.entries(coreDemand)) {
        if (demand <= 0) coreShareRatio[res] = 1;
        else coreShareRatio[res] = Math.min(1, Math.max(0, s.resources[res] / demand));
      }

      // Reserve survival buffer for colonists + core dome demand so incubators never starve colonists.
      // Smoothly ramp incubator throttle over a buffer band above survivalReserve to prevent on/off oscillation.
      const survivalReserve = {
        water: Math.max(1.0, COLONIST_RATES.waterUse * s.population * 1.5),
        food: Math.max(1.0, COLONIST_RATES.foodUse * s.population * 1.5),
      };
      const incShareRatio = {};
      for (const [res, demand] of Object.entries(incDemand)) {
        if (demand <= 0) {
          incShareRatio[res] = 1;
        } else {
          const reserved = (survivalReserve[res] || 0) + (coreDemand[res] || 0);
          const avail = Math.max(0, s.resources[res] - reserved);
          const rampBand = Math.max(4.0, (incRatePerSec[res] || 0) * 2.0);
          const bufferRatio = Math.min(1, avail / rampBand);
          incShareRatio[res] = Math.min(1, avail / demand, bufferRatio);
        }
      }

      let popBirthRate = 0;
      let activeIncubators = 0;
      let nextBirthSec = null;

      // Pass 2: execute dome conversions
      for (const d of s.domes) {
        const bp = BUILDINGS[d.type];
        if (d.efficiency <= 0) continue;

        const specMult = d.type === 'hub' ? 1 : Math.pow(2, d.specialists);
        const inputs = bp.io.in || {};

        if (d.type === 'incubator' && (!d.incubating || !canIncubate)) {
          d.ratesIn.power = bp.basePowerUse * 0.25;
          continue;
        }

        const ratios = d.type === 'incubator' ? incShareRatio : coreShareRatio;
        let limitRatio = 1.0;
        let limitingRes = null;
        for (const [res, rate] of Object.entries(inputs)) {
          if (res === 'power' || rate <= 0) continue;
          const r = ratios[res] !== undefined ? ratios[res] : 1;
          if (r < limitRatio) {
            limitRatio = r;
            limitingRes = res;
          }
        }

        const minRatio = d.type === 'incubator' ? 0.01 : 0.05;
        if (limitRatio < minRatio) {
          d.missingInput = limitingRes;
          d.starved = true;
          if (d.type === 'incubator' && limitingRes && survivalReserve[limitingRes]) {
            d.reserveNeeded = Math.ceil(survivalReserve[limitingRes]);
          }
          d.ratesIn.power = (bp.basePowerUse || 0) * 0.25;
          continue;
        }
        if (limitRatio < 0.95) {
          d.missingInput = limitingRes;
          if (d.type === 'incubator' && limitingRes && survivalReserve[limitingRes]) {
            d.reserveNeeded = Math.ceil(survivalReserve[limitingRes]);
          }
        }

        const runFactor = d.efficiency * limitRatio;
        if (inputs.power) d.ratesIn.power = inputs.power;

        if (d.type === 'incubator') {
          for (const [res, rate] of Object.entries(inputs)) {
            if (res === 'power') continue;
            const used = rate * runFactor * dt;
            s.resources[res] -= used;
            d.ratesIn[res] = rate * runFactor;
            cons[res] = (cons[res] || 0) + rate * runFactor;
          }
          const incSpeed = (runFactor * specMult) / bp.incubationTime;
          d.ratesOut.pop = incSpeed * 60;
          popBirthRate += incSpeed;
          activeIncubators += 1;
          const eta = (1 - d.incubationProgress) / Math.max(1e-6, incSpeed);
          if (nextBirthSec === null || eta < nextBirthSec) nextBirthSec = eta;

          d.incubationProgress += incSpeed * dt;
          if (d.incubationProgress >= 1) {
            d.incubationProgress = 0;
            if (s.embryos > 0) s.embryos -= 1;
            s.population += 1;
            s.adultsBorn += 1;
            this._pushAlert('good', 'Yeni koloni bireyi yetişti! (+1 Görevli)', d.x, d.y);
            if (s.autoAssignCrew && this.canAutoAssignCrew()) {
              this.autoAssignIdleSpecialists();
            }
          }
          continue;
        }

        for (const [res, rate] of Object.entries(inputs)) {
          if (res === 'power') continue;
          const used = rate * runFactor * dt;
          s.resources[res] -= used;
          d.ratesIn[res] = rate * runFactor;
          cons[res] = (cons[res] || 0) + rate * runFactor;
        }

        const outputs = bp.io.out || {};
        for (const [res, rate] of Object.entries(outputs)) {
          if (res === 'power') {
            d.ratesOut.power = rate * Math.pow(2, d.specialists);
            continue;
          }
          const producedRate = rate * runFactor * specMult;
          s.resources[res] += producedRate * dt;
          d.ratesOut[res] = producedRate;
          prod[res] = (prod[res] || 0) + producedRate;
        }
      }

      s.telemetry.popBirthRate = popBirthRate;
      s.telemetry.activeIncubators = activeIncubators;
      s.telemetry.nextBirthSec = nextBirthSec;
    }

    _updateColonists(dt, cons) {
      const s = this.state;
      const { COLONIST_RATES } = MC.Config;
      const pop = s.population;

      const waterRate = COLONIST_RATES.waterUse * pop;
      const foodRate = COLONIST_RATES.foodUse * pop;

      s.resources.water -= waterRate * dt;
      s.resources.food -= foodRate * dt;
      cons.water += waterRate;
      cons.food += foodRate;

      const hub = s.domes[0];
      if (hub) {
        hub.ratesIn.water = (hub.ratesIn.water || 0) + waterRate;
        hub.ratesIn.food = (hub.ratesIn.food || 0) + foodRate;
      }
    }

    _trimSpecialistsToPopulation() {
      const s = this.state;
      while (this.getAssignedSpecialists() > s.population) {
        // Remove specialist from non-hub domes first, then hub
        let target = null;
        for (let i = s.domes.length - 1; i >= 0; i--) {
          if (s.domes[i].specialists > 0) {
            target = s.domes[i];
            break;
          }
        }
        if (!target) break;
        target.specialists -= 1;
      }
      if (!this.canAutoAssignCrew()) {
        s.autoAssignCrew = false;
      }
    }

    _getStarvationWaveDeaths(waterOut, foodOut) {
      const s = this.state;
      if (s.population <= 1) return 1;
      const { COLONIST_RATES } = MC.Config;
      const waterNeed = Math.max(0.01, COLONIST_RATES.waterUse * s.population);
      const foodNeed = Math.max(0.01, COLONIST_RATES.foodUse * s.population);
      const waterDeficitRatio = waterOut
        ? Math.min(1, Math.max(0.25, (waterNeed - (s.telemetry.prod.water || 0)) / waterNeed))
        : 0;
      const foodDeficitRatio = foodOut
        ? Math.min(1, Math.max(0.25, (foodNeed - (s.telemetry.prod.food || 0)) / foodNeed))
        : 0;
      const severity = Math.max(waterDeficitRatio, foodDeficitRatio) + (waterOut && foodOut ? 0.5 : 0);
      return Math.min(s.population - 1, Math.max(1, Math.ceil(s.population * 0.12 * severity)));
    }

    _checkSurvivalFailure(dt) {
      const s = this.state;
      const hub = s.domes[0];
      const waterDeficit = s.netRates.water < -0.02 || s.telemetry.cons.water > s.telemetry.prod.water + 0.02;
      const foodDeficit = s.netRates.food < -0.02 || s.telemetry.cons.food > s.telemetry.prod.food + 0.02;
      const waterOut = s.resources.water <= 0.05 && waterDeficit;
      const foodOut = s.resources.food <= 0.05 && foodDeficit;

      if (!waterOut && !foodOut) {
        if (s.crisis.active) {
          const recoveredBuffer = s.resources.water >= 1.5 && s.resources.food >= 1.5;
          this._crisisClearTimer += dt;
          if (!recoveredBuffer && this._crisisClearTimer < 1.5) {
            return;
          }
        }
        this._shortageTimer = 0;
        this._crisisClearTimer = 0;
        this._crisisAlerted = false;
        this._lastSurvivorAlerted = false;
        s.crisis.active = false;
        s.crisis.level = 'none';
        s.crisis.message = '';
        s.telemetry.popDeathRate = 0;
        return;
      }

      this._crisisClearTimer = 0;

      const cause =
        waterOut && foodOut ? 'Su ve gıda' : waterOut ? 'Su' : 'Gıda';

      this._shortageTimer += dt;

      if (s.population <= 1) {
        // Last survivor warning phase (20 seconds grace window)
        s.crisis.active = true;
        s.crisis.level = 'last_survivor';
        s.telemetry.popDeathRate = 1 / 20;
        const rem = Math.max(0, Math.ceil(20 - this._shortageTimer));
        s.crisis.message = `SON UYARI: Kolonide son 1 birey kaldı! ${cause} tükendi (${rem}s)`;

        if (!this._lastSurvivorAlerted) {
          this._lastSurvivorAlerted = true;
          if (hub) {
            this._pushAlert('danger', `SON UYARI: Son 1 birey kaldı! (${cause} tükendi)`, hub.x, hub.y - 30);
          }
        }

        if (this._shortageTimer >= 20) {
          s.population = 0;
          this._trimSpecialistsToPopulation();
          s.gameOver = true;
          s.telemetry.popDeathRate = 0;
          s.gameOverReason = `${cause} tükendiği için kolonideki son birey de hayatını kaybetti.`;
        }
      } else {
        // Proportional starvation waves every 10 seconds based on population & shortage severity
        const waveInterval = 10;
        const deaths = this._getStarvationWaveDeaths(waterOut, foodOut);
        s.crisis.active = true;
        s.crisis.level = 'dying';
        s.telemetry.popDeathRate = deaths / waveInterval;
        const rem = Math.max(0, Math.ceil(waveInterval - this._shortageTimer));
        s.crisis.message =
          deaths > 1
            ? `UYARI: ${cause} tükendi! ${deaths} birey kaybedilecek (${rem}s)`
            : `UYARI: ${cause} tükendi! Bireyler ölmeye başlıyor (${rem}s)`;

        if (!this._crisisAlerted) {
          this._crisisAlerted = true;
          if (hub) {
            this._pushAlert('danger', `UYARI: ${cause} tükendi! Bireyler tehlikede`, hub.x, hub.y - 30);
          }
        }

        if (this._shortageTimer >= waveInterval) {
          this._shortageTimer = 0;
          s.population = Math.max(1, s.population - deaths);
          this._trimSpecialistsToPopulation();

          if (hub) {
            this._pushAlert(
              'danger',
              `${deaths} birey hayatını kaybetti! (Kalan nüfus: ${s.population})`,
              hub.x,
              hub.y - 20
            );
          }

          if (s.population === 1) {
            this._lastSurvivorAlerted = true;
            s.crisis.level = 'last_survivor';
            s.telemetry.popDeathRate = 1 / 20;
            s.crisis.message = `SON UYARI: Kolonide son 1 birey kaldı! ${cause} tükendi (20s)`;
            if (hub) {
              this._pushAlert('danger', 'SON UYARI: Kolonide son 1 birey kaldı!', hub.x, hub.y - 50);
            }
          }
        }
      }
    }

    _initTunnelParticles(tunnel) {
      const count = Math.max(3, Math.floor(tunnel.length / 42));
      tunnel.particles = [];
      for (let i = 0; i < count; i++) {
        tunnel.particles.push({
          t: i / count,
          dir: i % 2 === 0 ? 1 : -1,
          speed: 0.22 + Math.random() * 0.12,
          typeIdx: i,
        });
      }
    }

    _updateTunnels(dt) {
      for (const t of this.state.tunnels) {
        if (!t.active) continue;
        for (const p of t.particles) {
          p.t += p.dir * p.speed * dt;
          if (p.t > 1) p.t -= 1;
          if (p.t < 0) p.t += 1;
        }
      }
    }

    _updateRobots(dt) {
      const s = this.state;
      const hub = s.domes[0];
      if (!hub) return;

      for (const bot of s.robots) {
        const { moveSpeed, cargoMax, mineRate, cleanRate, repairRate } = this.getRobotStats(bot);

        if (bot.state === 'idle') {
          this._assignRobotTarget(bot);
        }

        if (bot.state === 'moving' || bot.state === 'returning') {
          const dx = bot.targetX - bot.x;
          const dy = bot.targetY - bot.y;
          const dist = Math.hypot(dx, dy);
          if (dist > 6) {
            bot.angle = Math.atan2(dy, dx);
            const stepDist = Math.min(dist, moveSpeed * dt);
            bot.x += (dx / dist) * stepDist;
            bot.y += (dy / dist) * stepDist;

            bot.trackTimer += stepDist;
            if (bot.trackTimer >= 12) {
              bot.trackTimer = 0;
              s.tracks.push({ x: bot.x, y: bot.y, angle: bot.angle, alpha: 0.42 });
              if (s.tracks.length > 260) s.tracks.shift();
            }
          } else {
            if (bot.state === 'returning') {
              if (bot.cargoType && bot.cargoAmount > 0) {
                s.resources[bot.cargoType] += bot.cargoAmount;
                bot.cargoAmount = 0;
                bot.cargoType = null;
              }
              bot.state = 'idle';
              bot.targetId = null;
            } else if (bot.targetType === 'deposit') {
              bot.state = 'mining';
            } else if (bot.targetType === 'external') {
              bot.state = 'cleaning';
            } else if (bot.targetType === 'dome') {
              bot.state = 'repairing';
            } else {
              bot.state = 'idle';
            }
          }
        } else if (bot.state === 'mining') {
          const dep = s.deposits.find((d) => d.id === bot.targetId);
          if (!dep || dep.amount <= 0) {
            bot.state = bot.cargoAmount > 0 ? 'returning' : 'idle';
            if (bot.state === 'returning') this._sendBotToHub(bot, hub);
            continue;
          }
          const mined = Math.min(dep.amount, cargoMax - bot.cargoAmount, mineRate * dt);
          dep.amount -= mined;
          bot.cargoType = dep.type;
          bot.cargoAmount += mined;
          bot.workProgress = bot.cargoAmount / cargoMax;

          if (bot.cargoAmount >= cargoMax - 0.05 || dep.amount <= 0) {
            this._sendBotToHub(bot, hub);
          }
        } else if (bot.state === 'cleaning') {
          const ext = s.externals.find((e) => e.id === bot.targetId);
          if (!ext || ext.dust <= 1) {
            bot.state = 'idle';
            bot.targetId = null;
            continue;
          }
          ext.dust = Math.max(0, ext.dust - cleanRate * dt);
          bot.workProgress = 1 - ext.dust / 100;
          if (ext.dust <= 1) {
            ext.dust = 0;
            bot.state = 'idle';
            bot.targetId = null;
          }
        } else if (bot.state === 'repairing') {
          const dome = this.getDome(bot.targetId);
          if (!dome || !dome.leaking) {
            bot.state = 'idle';
            bot.targetId = null;
            continue;
          }
          dome.integrity = Math.min(100, dome.integrity + repairRate * dt);
          bot.workProgress = dome.integrity / 100;
          if (dome.integrity >= 100) {
            dome.leaking = false;
            this._pushAlert('good', `${bot.name} sızıntıyı onardı`, dome.x, dome.y);
            bot.state = 'idle';
            bot.targetId = null;
          }
        }
      }
    }

    _sendBotToHub(bot, hub) {
      bot.state = 'returning';
      bot.targetType = 'hub';
      bot.targetId = hub.id;
      const angle = Math.atan2(bot.y - hub.y, bot.x - hub.x);
      bot.targetX = hub.x + Math.cos(angle) * (hub.radius + 14);
      bot.targetY = hub.y + Math.sin(angle) * (hub.radius + 14);
    }

    _assignRobotTarget(bot) {
      const s = this.state;
      const mode = bot.taskMode;

      const claimedDomes = new Set();
      const claimedExternals = new Set();
      for (const other of s.robots) {
        if (other.id === bot.id) continue;
        if (other.targetType === 'dome' && other.targetId) claimedDomes.add(other.targetId);
        if (other.targetType === 'external' && other.targetId) claimedExternals.add(other.targetId);
      }

      if (mode === 'auto' || mode === 'maintain') {
        const leaking =
          s.domes.find((d) => d.leaking && !claimedDomes.has(d.id)) ||
          s.domes.find((d) => d.leaking);
        if (leaking) {
          const angle = Math.atan2(bot.y - leaking.y, bot.x - leaking.x);
          bot.state = 'moving';
          bot.targetType = 'dome';
          bot.targetId = leaking.id;
          bot.targetX = leaking.x + Math.cos(angle) * (leaking.radius + 14);
          bot.targetY = leaking.y + Math.sin(angle) * (leaking.radius + 14);
          return;
        }
      }

      const dustThreshold = mode === 'maintain' ? 10 : 25;
      if (mode === 'auto' || mode === 'maintain') {
        let dustiest = null;
        let maxDust = dustThreshold;
        for (const ext of s.externals) {
          if (ext.type === 'solar' && ext.dust >= maxDust && !claimedExternals.has(ext.id)) {
            maxDust = ext.dust;
            dustiest = ext;
          }
        }
        if (dustiest) {
          bot.state = 'moving';
          bot.targetType = 'external';
          bot.targetId = dustiest.id;
          bot.targetX = dustiest.x + 14;
          bot.targetY = dustiest.y + 14;
          return;
        }
      }

      let desiredType = 'ice';
      if (mode === 'ice') desiredType = 'ice';
      else if (mode === 'rawMetal') desiredType = 'rawMetal';
      else {
        const iceRatio = s.resources.ice / Math.max(1, s.caps.ice);
        const metalRatio = s.resources.rawMetal / Math.max(1, s.caps.rawMetal);
        desiredType = iceRatio <= metalRatio ? 'ice' : 'rawMetal';
      }

      const findClosestDeposit = (type) => {
        let best = null;
        let bestDist = Infinity;
        for (const dep of s.deposits) {
          if (dep.type !== type || dep.amount <= 0) continue;
          const dist = Math.hypot(dep.x - bot.x, dep.y - bot.y);
          if (dist < bestDist) {
            bestDist = dist;
            best = dep;
          }
        }
        return best;
      };

      let targetDep = findClosestDeposit(desiredType);
      if (!targetDep) {
        targetDep = findClosestDeposit(desiredType === 'ice' ? 'rawMetal' : 'ice');
      }

      if (targetDep) {
        bot.state = 'moving';
        bot.targetType = 'deposit';
        bot.targetId = targetDep.id;
        const angle = Math.atan2(bot.y - targetDep.y, bot.x - targetDep.x);
        bot.targetX = targetDep.x + Math.cos(angle) * (targetDep.radius + 8);
        bot.targetY = targetDep.y + Math.sin(angle) * (targetDep.radius + 8);
      }
    }

    _replenishDepositsIfLow() {
      const s = this.state;
      if (s.tick % 90 !== 0) return; // check every 3 seconds
      const { WORLD } = MC.Config;
      const hub = s.domes[0];
      if (!hub) return;

      for (const type of ['ice', 'rawMetal']) {
        const activeCount = s.deposits.filter((d) => d.type === type && d.amount > 10).length;
        if (activeCount < 5) {
          const radius = 22 + Math.random() * 10;
          let chosen = null;
          for (let attempt = 0; attempt < 24; attempt++) {
            const angle = Math.random() * Math.PI * 2;
            const dist = 320 + Math.random() * 480;
            const cx = Math.max(120, Math.min(WORLD.WIDTH - 120, hub.x + Math.cos(angle) * dist));
            const cy = Math.max(120, Math.min(WORLD.HEIGHT - 120, hub.y + Math.sin(angle) * dist));
            let blocked = false;
            for (const d of s.domes) {
              if (Math.hypot(d.x - cx, d.y - cy) < d.radius + radius + 28) {
                blocked = true;
                break;
              }
            }
            if (!blocked) {
              for (const e of s.externals) {
                if (Math.hypot(e.x - cx, e.y - cy) < e.radius + radius + 24) {
                  blocked = true;
                  break;
                }
              }
            }
            if (!blocked) {
              for (const dep of s.deposits) {
                if (dep.amount > 0 && Math.hypot(dep.x - cx, dep.y - cy) < dep.radius + radius + 20) {
                  blocked = true;
                  break;
                }
              }
            }
            if (!blocked) {
              for (const t of s.tunnels) {
                const a = this.getDome(t.fromId);
                const b = this.getDome(t.toId);
                if (a && b && this._pointToSegmentDist(cx, cy, a.x, a.y, b.x, b.y) < radius + 22) {
                  blocked = true;
                  break;
                }
              }
            }
            if (!blocked) {
              chosen = { x: cx, y: cy };
              break;
            }
          }
          if (!chosen) continue;

          const maxAmount = Math.round(450 + Math.random() * 400);
          const nextDepId = s.deposits.reduce((m, d) => Math.max(m, d.id), 0) + 1;
          s.deposits.push({
            id: nextDepId,
            type,
            x: chosen.x,
            y: chosen.y,
            radius,
            amount: maxAmount,
            maxAmount,
            seed: Math.random() * 100,
          });
          this._pushAlert(
            'info',
            type === 'ice' ? 'Yeni Buz yatağı keşfedildi' : 'Yeni Ham Metal yatağı keşfedildi',
            chosen.x,
            chosen.y
          );
        }
      }
    }

    _updateTracksAndAlerts(dt) {
      const s = this.state;
      for (let i = s.tracks.length - 1; i >= 0; i--) {
        s.tracks[i].alpha -= dt * 0.015;
        if (s.tracks[i].alpha <= 0) s.tracks.splice(i, 1);
      }
      for (let i = s.alerts.length - 1; i >= 0; i--) {
        s.alerts[i].ttl -= dt;
        if (s.alerts[i].ttl <= 0) s.alerts.splice(i, 1);
      }
    }

    _updateStagesAndEndState() {
      const s = this.state;
      const hasWater = s.domes.some((d) => d.type === 'water' && d.connected);
      const hasPower = s.domes.some((d) => d.type === 'power' && d.connected);
      const hasFarm = s.domes.some((d) => d.type === 'farm' && d.connected);
      const hasFab = s.domes.some((d) => d.type === 'fab' && d.connected);
      const hasIncubator = s.domes.some((d) => d.type === 'incubator' && d.connected);

      if (s.stage === 1 && hasWater && hasPower) {
        s.stage = 2;
        this._pushAlert('good', 'Aşama 2: Tarım ve Metal İşleme', s.domes[0].x, s.domes[0].y);
      }
      if (s.stage === 2 && hasFarm && hasFab) {
        s.stage = 3;
        this._pushAlert('good', 'Aşama 3: Kuluçka Kubbesi', s.domes[0].x, s.domes[0].y);
      }
      if (s.stage === 3 && hasIncubator) {
        s.stage = 4;
        this._pushAlert('good', 'Aşama 4: Yeni Nesil', s.domes[0].x, s.domes[0].y);
      }
      if (!s.victory && s.adultsBorn >= 3) {
        s.victory = true;
        this._pushAlert('good', 'Mars Kolonisi Kendi Kendine Yetiyor!', s.domes[0].x, s.domes[0].y);
      }
    }

    _pushAlert(type, text, x, y) {
      const s = this.state;
      s.alerts.push({
        id: s.nextAlertId++,
        type,
        text,
        x,
        y,
        ttl: 4.5,
      });
      if (s.alerts.length > 6) s.alerts.shift();
    }
  }

  MC.Simulation = Simulation;
})(window);
