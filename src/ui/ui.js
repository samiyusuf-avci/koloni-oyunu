(function (global) {
  'use strict';

  const MC = (global.MarsColony = global.MarsColony || {});

  const ROBOT_STATE_LABELS = {
    idle: 'Bekliyor',
    moving: 'Yolda',
    mining: 'Kazıyor',
    cleaning: 'Temizliyor',
    repairing: 'Onarıyor',
    returning: 'Merkeze dönüyor',
  };

  class UIController {
    constructor(sim, renderer, canvas) {
      this.sim = sim;
      this.renderer = renderer;
      this.canvas = canvas;

      this.uiState = {
        tool: 'select', // 'select' | 'tunnel' | 'build'
        buildType: null,
        selectedDomeId: null,
        tunnelFromId: null,
        hoverValveId: null,
        mouseWorld: null,
      };

      this._isDragging = false;
      this._dragMoved = false;
      this._dragStart = { x: 0, y: 0 };
      this._keys = new Set();
      this._victoryShown = false;
      this._robotListSignature = '';
      this._crewListSignature = '';
      this._upgradesBuilt = false;

      this._bindDOM();
      this._bindCanvasInput();
      this._bindKeyboard();
    }

    _bindDOM() {
      const $ = (id) => document.getElementById(id);

      // Speed, Pause & Reset
      $('btn-pause').addEventListener('click', () => {
        this.sim.state.paused = !this.sim.state.paused;
        this._syncSpeedButtons();
      });
      $('btn-speed').addEventListener('click', () => {
        this.sim.state.speed = this.sim.state.speed === 1 ? 2 : 1;
        this._syncSpeedButtons();
      });
      $('btn-reset').addEventListener('click', () => {
        if (window.confirm('Mevcut koloni kaydını silip yeni bir koloni başlatmak istiyor musun?')) {
          this._restartGame();
        }
      });

      // Bottom Dock Tool Buttons
      document.querySelectorAll('#bottom-dock .dock-btn[data-tool]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const tool = btn.dataset.tool;
          const buildType = btn.dataset.build || null;
          this.setTool(tool, buildType);
        });
      });

      // Robot & Crew Drawers
      $('btn-robots').addEventListener('click', () => {
        $('crew-panel').classList.add('hidden');
        $('btn-crew').classList.remove('active');
        const open = !$('robot-panel').classList.toggle('hidden');
        $('btn-robots').classList.toggle('active', open);
        if (open) this.renderRobotPanel();
      });
      $('rp-close').addEventListener('click', () => {
        $('robot-panel').classList.add('hidden');
        $('btn-robots').classList.remove('active');
      });

      $('btn-crew').addEventListener('click', () => {
        $('robot-panel').classList.add('hidden');
        $('btn-robots').classList.remove('active');
        const open = !$('crew-panel').classList.toggle('hidden');
        $('btn-crew').classList.toggle('active', open);
        if (open) this.renderCrewPanel();
      });
      $('cp-close').addEventListener('click', () => {
        $('crew-panel').classList.add('hidden');
        $('btn-crew').classList.remove('active');
      });

      $('rp-build-bot').addEventListener('click', () => {
        const res = this.sim.buildRobot();
        if (!res.ok) this._toast(res.reason);
        this.renderRobotPanel();
      });

      // Dome Info Card controls
      $('dc-close').addEventListener('click', () => {
        this.uiState.selectedDomeId = null;
        $('dome-card').classList.add('hidden');
      });
      $('dc-spec-plus').addEventListener('click', () => {
        if (this.uiState.selectedDomeId) {
          this.sim.assignSpecialist(this.uiState.selectedDomeId, 1);
          this.updateDomeCard();
        }
      });
      $('dc-spec-minus').addEventListener('click', () => {
        if (this.uiState.selectedDomeId) {
          this.sim.assignSpecialist(this.uiState.selectedDomeId, -1);
          this.updateDomeCard();
        }
      });
      $('dc-toggle').addEventListener('click', () => {
        if (this.uiState.selectedDomeId) {
          this.sim.toggleDomeEnabled(this.uiState.selectedDomeId);
          this.updateDomeCard();
        }
      });
      $('dc-repair').addEventListener('click', () => {
        if (this.uiState.selectedDomeId) {
          this.sim.repairDome(this.uiState.selectedDomeId);
          this.updateDomeCard();
        }
      });
      $('dc-inc-toggle').addEventListener('click', () => {
        if (this.uiState.selectedDomeId) {
          this.sim.toggleIncubation(this.uiState.selectedDomeId);
          this.updateDomeCard();
        }
      });

      // Colony Handbook Modal (opened from Merkez Üs)
      $('btn-open-guide').addEventListener('click', () => {
        $('guide-modal').classList.remove('hidden');
      });
      $('guide-close').addEventListener('click', () => {
        $('guide-modal').classList.add('hidden');
      });
      $('guide-modal').addEventListener('click', (e) => {
        if (e.target === $('guide-modal')) $('guide-modal').classList.add('hidden');
      });

      // End Modal Continue & Restart
      $('end-continue').addEventListener('click', () => {
        $('end-modal').classList.add('hidden');
      });
      $('end-restart').addEventListener('click', () => {
        this._restartGame();
      });
    }

    _restartGame() {
      const $ = (id) => document.getElementById(id);
      if (MC.clearSave) MC.clearSave();
      this.sim.reset();
      this.uiState.selectedDomeId = null;
      this._victoryShown = false;
      this._robotListSignature = '';
      this._crewListSignature = '';
      this.setTool('select', null);
      this._syncSpeedButtons();
      $('dome-card').classList.add('hidden');
      $('robot-panel').classList.add('hidden');
      $('crew-panel').classList.add('hidden');
      $('btn-robots').classList.remove('active');
      $('btn-crew').classList.remove('active');
      $('end-modal').classList.add('hidden');
      this.renderer.camera.x = MC.Config.WORLD.WIDTH / 2;
      this.renderer.camera.y = MC.Config.WORLD.HEIGHT / 2;
      this.renderer.camera.zoom = 1.0;
      this.renderer._terrainBuilt = false;
      if (MC.saveNow) MC.saveNow();
    }

    setTool(tool, buildType = null) {
      this.uiState.tool = tool;
      this.uiState.buildType = buildType;
      this.uiState.tunnelFromId = null;

      document.querySelectorAll('#bottom-dock .dock-btn[data-tool]').forEach((b) => {
        const match =
          b.dataset.tool === tool && (b.dataset.build || null) === buildType;
        b.classList.toggle('active', match);
      });

      this.canvas.classList.toggle('build-cursor', tool === 'build' || tool === 'tunnel');
    }

    _syncSpeedButtons() {
      const pauseBtn = document.getElementById('btn-pause');
      const speedBtn = document.getElementById('btn-speed');
      pauseBtn.textContent = this.sim.state.paused ? '▶' : '⏸';
      pauseBtn.classList.toggle('active', this.sim.state.paused);
      speedBtn.textContent = `${this.sim.state.speed}x`;
      speedBtn.classList.toggle('active', this.sim.state.speed === 2);
    }

    _bindKeyboard() {
      window.addEventListener('keydown', (e) => {
        if (e.code === 'Escape') {
          this.setTool('select', null);
          this.uiState.selectedDomeId = null;
          document.getElementById('dome-card').classList.add('hidden');
          document.getElementById('robot-panel').classList.add('hidden');
          document.getElementById('crew-panel').classList.add('hidden');
          document.getElementById('guide-modal').classList.add('hidden');
          document.getElementById('btn-robots').classList.remove('active');
          document.getElementById('btn-crew').classList.remove('active');
          return;
        }
        if (e.code === 'Space') {
          e.preventDefault();
          this.sim.state.paused = !this.sim.state.paused;
          this._syncSpeedButtons();
          return;
        }
        this._keys.add(e.code);
      });
      window.addEventListener('keyup', (e) => this._keys.delete(e.code));
    }

    updateCameraPan(frameDt) {
      const panSpeed = 420 * frameDt;
      if (this._keys.has('KeyW') || this._keys.has('ArrowUp')) this.renderer.pan(0, panSpeed);
      if (this._keys.has('KeyS') || this._keys.has('ArrowDown')) this.renderer.pan(0, -panSpeed);
      if (this._keys.has('KeyA') || this._keys.has('ArrowLeft')) this.renderer.pan(panSpeed, 0);
      if (this._keys.has('KeyD') || this._keys.has('ArrowRight')) this.renderer.pan(-panSpeed, 0);
    }

    _bindCanvasInput() {
      const c = this.canvas;

      c.addEventListener('contextmenu', (e) => e.preventDefault());

      c.addEventListener('mousedown', (e) => {
        if (e.button === 2) {
          // Right click cancels build/tunnel tool
          if (this.uiState.tool !== 'select') {
            this.setTool('select', null);
            return;
          }
        }
        this._isDragging = true;
        this._dragMoved = false;
        this._dragStart = { x: e.clientX, y: e.clientY };
      });

      window.addEventListener('mousemove', (e) => {
        const rect = c.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        this.uiState.mouseWorld = this.renderer.screenToWorld(sx, sy);

        if (this._isDragging) {
          const dx = e.clientX - this._dragStart.x;
          const dy = e.clientY - this._dragStart.y;
          if (Math.hypot(dx, dy) > 4) this._dragMoved = true;
          if (this._dragMoved) {
            this.renderer.pan(dx, dy);
            this._dragStart = { x: e.clientX, y: e.clientY };
            c.classList.add('dragging');
          }
          return;
        }

        // Hover valve or dome check for crisp pointer cursor
        const valveTunnel = this._hitTestValve(this.uiState.mouseWorld.x, this.uiState.mouseWorld.y);
        const hoverDome = !valveTunnel ? this._hitTestDome(this.uiState.mouseWorld.x, this.uiState.mouseWorld.y) : null;
        this.uiState.hoverValveId = valveTunnel ? valveTunnel.id : null;
        c.classList.toggle(
          'pointer-cursor',
          Boolean(valveTunnel || hoverDome) && this.uiState.tool === 'select'
        );
      });

      window.addEventListener('mouseup', (e) => {
        if (!this._isDragging) return;
        this._isDragging = false;
        c.classList.remove('dragging');
        if (this._dragMoved || e.button !== 0) return;

        // Treat as canvas click
        const rect = c.getBoundingClientRect();
        if (
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom
        ) {
          return;
        }
        const world = this.renderer.screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
        this._handleCanvasClick(world.x, world.y);
      });

      c.addEventListener(
        'wheel',
        (e) => {
          e.preventDefault();
          const rect = c.getBoundingClientRect();
          this.renderer.zoomAt(e.deltaY, e.clientX - rect.left, e.clientY - rect.top);
        },
        { passive: false }
      );
    }

    _hitTestDome(wx, wy) {
      for (const d of this.sim.state.domes) {
        if (Math.hypot(d.x - wx, d.y - wy) <= d.radius + 6) return d;
      }
      return null;
    }

    _hitTestValve(wx, wy) {
      for (const t of this.sim.state.tunnels) {
        const a = this.sim.getDome(t.fromId);
        const b = this.sim.getDome(t.toId);
        if (!a || !b) continue;
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        if (Math.hypot(mx - wx, my - wy) <= 13) return t;
      }
      return null;
    }

    _handleCanvasClick(wx, wy) {
      const { tool, buildType } = this.uiState;

      if (tool === 'build' && buildType) {
        const res = this.sim.buildBuilding(buildType, wx, wy);
        if (!res.ok) {
          this._toast(res.reason);
        } else if (res.entity && MC.Config.BUILDINGS[buildType].category === 'dome') {
          this.uiState.selectedDomeId = res.entity.id;
          this.setTool('select', null);
          this.updateDomeCard();
        }
        return;
      }

      if (tool === 'tunnel') {
        const dome = this._hitTestDome(wx, wy);
        if (!dome) return;
        if (!this.uiState.tunnelFromId) {
          this.uiState.tunnelFromId = dome.id;
        } else {
          const res = this.sim.buildTunnel(this.uiState.tunnelFromId, dome.id);
          if (!res.ok) this._toast(res.reason);
          this.uiState.tunnelFromId = null;
        }
        return;
      }

      // Select tool: check airlock valve first, then domes
      const valve = this._hitTestValve(wx, wy);
      if (valve) {
        this.sim.toggleValve(valve.id);
        return;
      }

      const dome = this._hitTestDome(wx, wy);
      if (dome) {
        this.uiState.selectedDomeId = dome.id;
        this.updateDomeCard();
      } else {
        this.uiState.selectedDomeId = null;
        document.getElementById('dome-card').classList.add('hidden');
      }
    }

    _toast(msg) {
      const hub = this.sim.state.domes[0];
      const pos = this.uiState.mouseWorld || (hub ? { x: hub.x, y: hub.y } : { x: 1200, y: 800 });
      this.sim._pushAlert('warn', msg, pos.x, pos.y);
    }

    /* ============================================================
     * HUD SYNCHRONIZATION (called ~6-10 times/sec)
     * ============================================================ */

    updateHUD() {
      const s = this.sim.state;
      const $ = (id) => document.getElementById(id);

      // Resources & trends
      for (const key of ['power', 'water', 'food', 'ice', 'rawMetal', 'metal']) {
        const el = $(`res-${key}`);
        if (el) el.textContent = Math.floor(s.resources[key]);

        const pill = document.querySelector(`.res-pill[data-res="${key}"]`);
        if (pill && ['power', 'water', 'food'].includes(key)) {
          pill.classList.toggle('low', s.resources[key] < 12);
        }

        const trendEl = $(`trend-${key}`);
        if (trendEl) {
          const r = s.netRates[key] || 0;
          if (r > 0.08) {
            trendEl.textContent = '▲';
            trendEl.className = 'res-trend up';
          } else if (r < -0.08) {
            trendEl.textContent = '▼';
            trendEl.className = 'res-trend down';
          } else {
            trendEl.textContent = '';
            trendEl.className = 'res-trend';
          }
        }
      }

      // Sol Day/Night Ring
      const circ = 2 * Math.PI * 14; // 87.96
      const arc = $('sol-arc');
      arc.style.strokeDashoffset = circ * (1 - s.env.solProgress);
      const isDay = s.env.sunlight > 0.08;
      arc.style.stroke = isDay ? '#fde047' : '#818cf8';
      $('sol-icon').textContent = isDay ? '☀' : '☾';
      $('sol-label').textContent = `SOL ${s.env.sol}`;
      $('env-temp').textContent = `${Math.round(s.env.ambientTemp)}°C`;
      $('storm-badge').classList.toggle('hidden', !s.env.stormActive);

      // Population & Idle
      $('hud-pop').textContent = s.population;
      $('hud-idle').textContent = `(${this.sim.getIdleSpecialists()} boş)`;

      // Stage Indicator
      const st = MC.Config.STAGES[Math.min(MC.Config.STAGES.length - 1, s.stage - 1)];
      $('stage-num').textContent = s.victory ? '★' : `A${st.id}`;
      $('stage-hint').textContent = s.victory ? 'Koloni Kendi Kendine Yetiyor' : st.hint;

      // Active Floating Panels
      if (this.uiState.selectedDomeId) {
        this.updateDomeCard();
      }
      if (!$('robot-panel').classList.contains('hidden')) {
        this.renderRobotPanel();
      }
      if (!$('crew-panel').classList.contains('hidden')) {
        this.renderCrewPanel();
      }

      // Crisis / Survival Warning Banner
      const crisisEl = $('crisis-banner');
      if (s.crisis && s.crisis.active && !s.gameOver) {
        crisisEl.classList.remove('hidden');
        const isLast = s.crisis.level === 'last_survivor';
        crisisEl.classList.toggle('last-survivor', isLast);
        $('crisis-icon').textContent = isLast ? '🚨' : '⚠';
        $('crisis-text').textContent = s.crisis.message;
      } else {
        crisisEl.classList.add('hidden');
      }

      // Victory & Game Over Modals
      if (s.gameOver && $('end-modal').classList.contains('hidden')) {
        $('end-title').textContent = 'Koloni Kaybedildi';
        $('end-reason').textContent = s.gameOverReason;
        $('end-continue').classList.add('hidden');
        $('end-modal').classList.remove('hidden');
      } else if (s.victory && !this._victoryShown) {
        this._victoryShown = true;
        $('end-title').textContent = 'Mars Kolonisi Başarılı!';
        $('end-reason').textContent =
          'Yeni nesil koloni bireyleri yetişti ve altyapı sürdürülebilir dengeye ulaştı.';
        $('end-continue').classList.remove('hidden');
        $('end-modal').classList.remove('hidden');
      }
    }

    updateDomeCard() {
      const d = this.sim.getDome(this.uiState.selectedDomeId);
      const card = document.getElementById('dome-card');
      if (!d) {
        card.classList.add('hidden');
        return;
      }
      card.classList.remove('hidden');

      const bp = MC.Config.BUILDINGS[d.type];
      const { RESOURCES } = MC.Config;
      const $ = (id) => document.getElementById(id);

      $('dc-dot').style.background = bp.accent;
      $('dc-name').textContent = bp.name;
      $('dc-recipe').textContent = bp.recipe || '';
      $('dc-pressure').textContent = `${Math.round(d.pressure)}%`;
      $('dc-temp').textContent = `${Math.round(d.temperature)}°C`;
      $('dc-eff').textContent = `${Math.round(d.efficiency * 100)}%`;

      // Alerts inside card
      const alertsEl = $('dc-alerts');
      alertsEl.innerHTML = '';
      if (d.leaking) {
        alertsEl.innerHTML += `<div class="dc-alert-chip">Basınç sızıntısı! Valfi kapat veya onar.</div>`;
      }
      if (d.frozen) {
        alertsEl.innerHTML += `<div class="dc-alert-chip cold">Donma! Batarya/Isıtıcı yetersiz.</div>`;
      }
      if (!d.connected) {
        alertsEl.innerHTML += `<div class="dc-alert-chip">Ağdan izole (Tünel valfi kapalı).</div>`;
      }
      if (d.missingInput) {
        const resMeta = RESOURCES[d.missingInput] || { label: d.missingInput };
        alertsEl.innerHTML += `<div class="dc-alert-chip warn">Hammadde yetersiz: ${resMeta.label}</div>`;
      }

      // Hub shows full Colony Analytics; other domes show their focused Input / Output
      const isHub = d.type === 'hub';
      $('dc-io-section').classList.toggle('hidden', isHub);
      $('dc-hub-overview').classList.toggle('hidden', !isHub);

      if (isHub) {
        const s = this.sim.state;
        const tableEl = $('hub-res-table');
        const keys = ['power', 'water', 'food', 'ice', 'rawMetal', 'metal'];
        tableEl.innerHTML = keys
          .map((k) => {
            const meta = RESOURCES[k];
            const val = Math.floor(s.resources[k]);
            const cap = Math.floor(s.caps[k]);
            const net =
              k === 'power'
                ? s.telemetry.powerGen - s.telemetry.powerUse
                : (s.telemetry.prod[k] || 0) - (s.telemetry.cons[k] || 0);
            const cls = net > 0.05 ? 'pos' : net < -0.05 ? 'neg' : 'flat';
            const sign = net > 0.05 ? '+' : '';
            const netTxt =
              k === 'ice' || k === 'rawMetal'
                ? `−${(s.telemetry.cons[k] || 0).toFixed(1)}/s`
                : `${sign}${net.toFixed(1)}/s`;
            return `<div class="hub-res-row">
              <span class="hub-res-name"><span class="res-dot" style="background:${meta.color}"></span>${meta.label}</span>
              <span class="hub-res-stock">${val}/${cap}</span>
              <span class="hub-res-net ${cls}">${netTxt}</span>
            </div>`;
          })
          .join('');
      } else {
        const renderIO = (obj, sign) => {
          const entries = Object.entries(obj).filter(([, v]) => v > 0.01);
          if (entries.length === 0) return '<span style="color:#64748b;font-size:11px">—</span>';
          return entries
            .map(([k, v]) => {
              const meta = RESOURCES[k] || { label: k, color: '#cbd5e1' };
              return `<div class="io-item"><span class="res-dot" style="background:${meta.color}"></span><span class="io-name">${meta.label}</span><span class="io-val">${sign}${v.toFixed(1)}/s</span></div>`;
            })
            .join('');
        };
        $('dc-in').innerHTML = renderIO(d.ratesIn, '−');
        $('dc-out').innerHTML = renderIO(d.ratesOut, '+');
      }

      // Specialist Row
      $('dc-spec-role').textContent = `${bp.specialistRole} Görevlisi`;
      $('dc-spec-desc').textContent = bp.specialistDesc;
      $('dc-spec-count').textContent = `${d.specialists}/${bp.maxSpecialists}`;

      // Incubator section
      const incWrap = $('dc-inc-wrap');
      if (d.type === 'incubator') {
        incWrap.classList.remove('hidden');
        const pct = Math.round(d.incubationProgress * 100);
        const modeLabel =
          this.sim.state.embryos > 0
            ? 'Embriyo Kuluçkası'
            : this.sim.state.population >= 2
            ? 'Yeni Nesil Yetiştirme'
            : 'Embriyo Gerekli';
        incWrap.querySelector('.inc-head span').textContent = modeLabel;
        $('dc-inc-pct').textContent = `${pct}%`;
        $('dc-inc-bar').style.width = `${pct}%`;
        $('dc-inc-toggle').textContent = d.incubating ? 'Kuluçkayı Duraklat' : 'Kuluçkayı Başlat';
      } else {
        incWrap.classList.add('hidden');
      }

      // Action buttons
      $('dc-repair').classList.toggle('hidden', !d.leaking);
      const toggleBtn = $('dc-toggle');
      toggleBtn.classList.toggle('hidden', d.type === 'hub');
      toggleBtn.textContent = d.enabled ? 'Sistemi Kapat' : 'Sistemi Aç';
    }

    renderRobotPanel() {
      const s = this.sim.state;
      const $ = (id) => document.getElementById(id);
      const hasFab = this.sim.hasFabDome();

      $('rp-count').textContent = s.robots.length;
      const buildBtn = $('rp-build-bot');
      const botCost = this.sim.getRobotCost();
      buildBtn.textContent = `+ Robot (${botCost} Metal)`;
      buildBtn.disabled = !hasFab || s.robots.length >= MC.Config.ROBOT_BASE.maxRobots || s.resources.metal < botCost;

      $('rp-fab-note').textContent = hasFab ? '' : '(Aktif Metal İşleme kubbesi gerekli)';

      // Rebuild robot list DOM ONLY when robot IDs change (prevents closing <select> dropdown!)
      const listEl = $('rp-list');
      const sig = s.robots.map((b) => b.id).join(',');
      if (sig !== this._robotListSignature) {
        this._robotListSignature = sig;
        listEl.innerHTML = '';
        for (const bot of s.robots) {
          const row = document.createElement('div');
          row.className = 'robot-row';
          row.dataset.botId = String(bot.id);
          row.innerHTML = `
            <div>
              <div class="robot-name">${bot.name}</div>
              <div class="robot-state" data-role="state"></div>
            </div>
          `;
          const sel = document.createElement('select');
          sel.className = 'task-select';
          for (const t of Object.values(MC.Config.ROBOT_TASKS)) {
            const opt = document.createElement('option');
            opt.value = t.id;
            opt.textContent = t.label;
            if (bot.taskMode === t.id) opt.selected = true;
            sel.appendChild(opt);
          }
          sel.addEventListener('change', () => this.sim.setRobotTask(bot.id, sel.value));
          row.appendChild(sel);
          listEl.appendChild(row);
        }
      }

      // In-place text updates for robot status (never touches focused <select>)
      for (const bot of s.robots) {
        const row = listEl.querySelector(`.robot-row[data-bot-id="${bot.id}"]`);
        if (!row) continue;
        const cargoTxt = bot.cargoAmount > 0.5
          ? ` · ${Math.round(bot.cargoAmount)} ${bot.cargoType === 'ice' ? 'Buz' : 'Ham Metal'}`
          : '';
        const stEl = row.querySelector('[data-role="state"]');
        if (stEl) stEl.textContent = `${ROBOT_STATE_LABELS[bot.state] || bot.state}${cargoTxt}`;
      }

      // Build upgrades grid once, then update in-place
      const upgEl = $('rp-upgrades');
      if (!this._upgradesBuilt) {
        this._upgradesBuilt = true;
        upgEl.innerHTML = '';
        for (const upg of Object.values(MC.Config.ROBOT_UPGRADES)) {
          const card = document.createElement('div');
          card.className = 'upg-card';
          card.dataset.upgId = upg.id;
          card.innerHTML = `
            <div class="upg-title" data-role="title"></div>
            <div class="upg-desc">${upg.desc}</div>
          `;
          const btn = document.createElement('button');
          btn.className = 'action-btn small';
          btn.dataset.role = 'btn';
          btn.addEventListener('click', () => {
            const res = this.sim.buyRobotUpgrade(upg.id);
            if (!res.ok) this._toast(res.reason);
            this.renderRobotPanel();
          });
          card.appendChild(btn);
          upgEl.appendChild(card);
        }
      }

      for (const upg of Object.values(MC.Config.ROBOT_UPGRADES)) {
        const card = upgEl.querySelector(`.upg-card[data-upg-id="${upg.id}"]`);
        if (!card) continue;
        const lvl = s.upgrades[upg.id] || 0;
        const maxed = lvl >= upg.maxLevel;
        const cost = this.sim.getUpgradeCost(upg.id);
        card.querySelector('[data-role="title"]').textContent = `${upg.name} (${lvl}/${upg.maxLevel})`;
        const btn = card.querySelector('[data-role="btn"]');
        btn.textContent = maxed ? 'Maksimum' : `${cost} Metal`;
        btn.disabled = maxed || !hasFab || s.resources.metal < cost;
      }
    }

    renderCrewPanel() {
      const s = this.sim.state;
      const $ = (id) => document.getElementById(id);

      $('cp-total').textContent = s.population;
      $('cp-idle').textContent = this.sim.getIdleSpecialists();

      const listEl = $('cp-list');
      const sig = s.domes.map((d) => d.id).join(',');
      if (sig !== this._crewListSignature) {
        this._crewListSignature = sig;
        listEl.innerHTML = '';
        for (const d of s.domes) {
          const bp = MC.Config.BUILDINGS[d.type];
          const row = document.createElement('div');
          row.className = 'crew-row';
          row.dataset.domeId = String(d.id);
          row.innerHTML = `
            <div style="display:flex;align-items:center;gap:7px">
              <span class="res-dot" style="background:${bp.accent}"></span>
              <div>
                <div class="robot-name">${bp.name}</div>
                <div class="robot-state">${bp.specialistDesc}</div>
              </div>
            </div>
            <div class="spec-ctrl">
              <button class="step-btn" data-act="-1">−</button>
              <span data-role="count"></span>
              <button class="step-btn" data-act="1">+</button>
            </div>
          `;
          row.querySelectorAll('.step-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
              this.sim.assignSpecialist(d.id, Number(btn.dataset.act));
              this.renderCrewPanel();
              this.updateHUD();
            });
          });
          listEl.appendChild(row);
        }
      }

      for (const d of s.domes) {
        const bp = MC.Config.BUILDINGS[d.type];
        const row = listEl.querySelector(`.crew-row[data-dome-id="${d.id}"]`);
        if (!row) continue;
        const cntEl = row.querySelector('[data-role="count"]');
        if (cntEl) cntEl.textContent = `${d.specialists}/${bp.maxSpecialists}`;
      }
    }
  }

  MC.UIController = UIController;
})(window);
