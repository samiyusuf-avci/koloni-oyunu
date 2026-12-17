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

  const RESOURCE_ICONS = {
    power: {
      color: '#facc15',
      svg: '<path fill="currentColor" d="M13.2 2L4.5 13.4h6.1L9.6 22l9.9-12.2h-6.3L13.2 2z"/>',
    },
    water: {
      color: '#38bdf8',
      svg: '<path fill="currentColor" d="M12 2.5C12 2.5 5.5 10 5.5 14.8a6.5 6.5 0 0 0 13 0C18.5 10 12 2.5 12 2.5z"/><path fill="rgba(15,23,42,0.35)" d="M9.4 15.2a2.6 2.6 0 0 0 2.1 2.5.6.6 0 0 1-.2 1.2 3.8 3.8 0 0 1-3.1-3.7c0-.7.3-1.5.7-2.2a.6.6 0 0 1 1 .6c-.3.6-.5 1.1-.5 1.6z"/>',
    },
    food: {
      color: '#4ade80',
      svg: '<path fill="currentColor" d="M19.8 4.2C13.6 4 8.2 6.8 6.1 12.2c-.8 2-.9 4.1-.4 5.9l-1.5 1.5a.9.9 0 0 0 1.3 1.3l1.5-1.5c1.8.5 3.9.4 5.9-.4 5.4-2.1 8.2-7.5 7.9-13.8a1 1 0 0 0-1-1z"/><path fill="none" stroke="rgba(15,23,42,0.55)" stroke-width="1.8" stroke-linecap="round" d="M8.2 15.8c2.2-2.2 5-4.3 8.1-6"/>',
    },
    ice: {
      color: '#bae6fd',
      svg: '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2.5v19M3.8 7.25l16.4 9.5M20.2 7.25l-16.4 9.5"/><path d="M9.5 4.5L12 7l2.5-2.5M9.5 19.5L12 17l2.5 2.5"/><path d="M4.5 10.5L7.8 9.6 7 6.3M19.5 13.5l-3.3.9.8 3.3"/><path d="M17 6.3l-.8 3.3 3.3.9M7 17.7l.8-3.3-3.3-.9"/></g>',
    },
    rawMetal: {
      color: '#f59e0b',
      svg: '<path fill="currentColor" d="M12 2.5L15.4 7.8 14.2 20.5H9.8L8.6 7.8z"/><path fill="#d97706" d="M5.2 8.2L7.6 19.8H3.6L2.4 13z"/><path fill="#fbbf24" d="M18.8 9.2L21.6 13.4 20.2 19.8H16.2z"/><path fill="#fef3c7" opacity="0.55" d="M12 2.5l1.5 5.3-1.5 10.6-1.5-10.6z"/>',
    },
    metal: {
      color: '#e2e8f0',
      svg: '<path fill="currentColor" fill-rule="evenodd" d="M12 2.2l8.5 4.9v9.8L12 21.8l-8.5-4.9V7.1L12 2.2zm0 5.6a4.2 4.2 0 1 0 0 8.4 4.2 4.2 0 0 0 0-8.4z"/><path fill="#94a3b8" d="M20.5 7.1v9.8L12 21.8v-3l5.9-3.4V8.6z"/><path fill="#ffffff" opacity="0.55" d="M12 2.2L3.5 7.1l2.6 1.5L12 5.2l5.9 3.4 2.6-1.5z"/>',
    },
    pop: {
      color: '#c084fc',
      svg: '<circle cx="12" cy="7.5" r="4" fill="currentColor"/><path fill="currentColor" d="M4.5 20.5c0-3.9 3.4-6.5 7.5-6.5s7.5 2.6 7.5 6.5a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1z"/>',
    },
  };

  function renderResourceIcon(key, fallbackColor = '#cbd5e1') {
    const icon = RESOURCE_ICONS[key];
    if (!icon) {
      return `<span class="res-dot" style="background:${fallbackColor}"></span>`;
    }
    return `<svg class="res-ico res-ico-sm" viewBox="0 0 24 24" aria-hidden="true" style="color:${icon.color}">${icon.svg}</svg>`;
  }

  class UIController {
    constructor(sim, renderer, canvas) {
      this.sim = sim;
      this.renderer = renderer;
      this.canvas = canvas;

      this.uiState = {
        tool: 'select', // 'select' | 'tunnel' | 'build' | 'demolish'
        buildType: null,
        selectedDomeId: null,
        tunnelFromId: null,
        hoverValveId: null,
        demolishTarget: null,
        mouseWorld: null,
      };

      this._isDragging = false;
      this._dragMoved = false;
      this._dragStart = { x: 0, y: 0 };
      this._touchMode = null; // 'pan' | 'pinch' | null
      this._pinchDist = 0;
      this._pinchMid = { x: 0, y: 0 };
      this._lastTouchTime = 0;
      this._keys = new Set();
      this._victoryShown = Boolean(sim.state.victory);
      this._robotListSignature = '';
      this._crewListSignature = '';

      this._bindDOM();
      this._bindDockTooltips();
      this._bindCanvasInput();
      this._bindKeyboard();
      this._syncSpeedButtons();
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

      // Bottom Dock & Energy Submenu Tool Buttons
      document.querySelectorAll('#bottom-dock .dock-btn[data-tool], #energy-submenu .dock-btn[data-tool]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const tool = btn.dataset.tool;
          const buildType = btn.dataset.build || null;
          this._closeEnergySubmenu();
          // Tapping the active build/tunnel button again cancels back to Select (handy on mobile)
          if (tool !== 'select' && this.uiState.tool === tool && this.uiState.buildType === buildType) {
            this.setTool('select', null);
          } else {
            this.setTool(tool, buildType);
            if (tool !== 'select' && this._isMobileLayout()) {
              this._closeMobilePanels();
            }
          }
        });
      });

      // Energy upward submenu toggle
      $('btn-energy-menu').addEventListener('click', (e) => {
        e.stopPropagation();
        const sub = $('energy-submenu');
        const willOpen = sub.classList.contains('hidden');
        if (willOpen) {
          sub.classList.remove('hidden');
          const btnRect = $('btn-energy-menu').getBoundingClientRect();
          const subW = sub.offsetWidth || 190;
          const rawCenter = btnRect.left + btnRect.width / 2;
          const clamped = Math.max(subW / 2 + 8, Math.min(window.innerWidth - subW / 2 - 8, rawCenter));
          sub.style.left = `${clamped}px`;
        } else {
          sub.classList.add('hidden');
        }
      });

      // Robot & Crew Drawers
      $('btn-robots').addEventListener('click', () => {
        this._closeEnergySubmenu();
        $('crew-panel').classList.add('hidden');
        const open = !$('robot-panel').classList.toggle('hidden');
        $('btn-robots').classList.toggle('active', open);
        if (open) {
          if (this._isMobileLayout()) {
            this.uiState.selectedDomeId = null;
            $('dome-card').classList.add('hidden');
          }
          this.renderRobotPanel();
        }
      });
      $('rp-close').addEventListener('click', () => {
        $('robot-panel').classList.add('hidden');
        $('btn-robots').classList.remove('active');
      });

      $('cp-close').addEventListener('click', () => {
        $('crew-panel').classList.add('hidden');
      });

      $('cp-auto-crew').addEventListener('click', () => {
        this.sim.toggleAutoAssignCrew();
        this.renderCrewPanel();
        this.updateHUD();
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
      $('dc-demolish').addEventListener('click', () => {
        if (!this.uiState.selectedDomeId) return;
        const targetId = this.uiState.selectedDomeId;
        const res = this.sim.demolishDome(targetId);
        if (!res.ok) {
          this._toast(res.reason);
        } else {
          if (this.uiState.tunnelFromId === targetId) this.uiState.tunnelFromId = null;
          this.uiState.selectedDomeId = null;
          $('dome-card').classList.add('hidden');
          this.updateHUD();
        }
      });
      $('dc-repair').addEventListener('click', () => {
        if (this.uiState.selectedDomeId) {
          const ok = this.sim.repairDome(this.uiState.selectedDomeId);
          if (!ok) this._toast('Yetersiz Metal (3 gerekli)');
          this.updateDomeCard();
        }
      });
      $('dc-inc-toggle').addEventListener('click', () => {
        if (this.uiState.selectedDomeId) {
          this.sim.toggleIncubation(this.uiState.selectedDomeId);
          this.updateDomeCard();
        }
      });
      $('dc-open-crew').addEventListener('click', () => {
        $('robot-panel').classList.add('hidden');
        $('btn-robots').classList.remove('active');
        const open = !$('crew-panel').classList.toggle('hidden');
        if (open) {
          if (this._isMobileLayout()) {
            this.uiState.selectedDomeId = null;
            $('dome-card').classList.add('hidden');
          }
          this.renderCrewPanel();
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

      // Close custom dropdowns & energy submenu when clicking outside
      document.addEventListener('click', (e) => {
        if (!e.target.closest('.custom-select')) {
          this._closeTaskMenus();
        }
        if (!e.target.closest('#energy-submenu') && !e.target.closest('#btn-energy-menu')) {
          this._closeEnergySubmenu();
        }
      });
    }

    _bindDockTooltips() {
      const tip = document.getElementById('dock-tooltip');
      if (!tip) return;
      const buttons = document.querySelectorAll('#bottom-dock .dock-btn, #energy-submenu .dock-btn');
      this._hoveredDockBtn = null;

      buttons.forEach((btn) => {
        btn.addEventListener('mouseenter', () => {
          if (Date.now() - this._lastTouchTime < 600) return;
          this._hoveredDockBtn = btn;
          this._showDockTooltip(btn);
        });
        btn.addEventListener('mouseleave', () => {
          if (this._hoveredDockBtn === btn) {
            this._hoveredDockBtn = null;
            this._hideDockTooltip();
          }
        });
        btn.addEventListener('click', () => {
          this._hideDockTooltip();
        });
      });

      window.addEventListener('scroll', () => this._hideDockTooltip(), true);
      window.addEventListener('resize', () => this._hideDockTooltip());
    }

    _hideDockTooltip() {
      const tip = document.getElementById('dock-tooltip');
      if (tip) tip.classList.add('hidden');
    }

    _buildDockTooltipHtml(btn) {
      const { BUILDINGS, RESOURCES, TUNNEL, ROBOT_BASE } = MC.Config;
      const s = this.sim.state;
      const metal = s.resources.metal;
      const buildType = btn.dataset.build;
      const tool = btn.dataset.tool;

      const fmtList = (obj, prefix = '', suffix = '') =>
        Object.entries(obj || {})
          .filter(([, v]) => v > 0)
          .map(([k, v]) => {
            const lbl = (RESOURCES[k] && RESOURCES[k].label) || k;
            const valStr = Number.isInteger(v) ? String(v) : v.toFixed(v < 1 ? 2 : 1).replace(/0$/, '').replace(/\.$/, '');
            return `${prefix}${valStr} ${lbl}${suffix}`;
          })
          .join(' · ');

      if (buildType && BUILDINGS[buildType]) {
        const bp = BUILDINGS[buildType];
        const cost = this.sim.getBuildingCost(buildType);
        const canAfford = metal >= cost;
        const costSuffix = bp.category === 'dome' ? ' Metal + Tünel' : ' Metal';
        const rows = [];

        if (buildType === 'solar') {
          rows.push({ lbl: 'Üretim', val: `Maks +${bp.maxPowerOut} Enerji/s`, cls: 'pos' });
          rows.push({ lbl: 'Koşul', val: 'Gündüz (tozlanabilir)', cls: 'warn' });
        } else if (buildType === 'wind') {
          rows.push({ lbl: 'Üretim', val: `+${bp.basePowerOut} Enerji/s`, cls: 'pos' });
          rows.push({ lbl: 'Fırtınada', val: `+${bp.stormPowerOut} Enerji/s`, cls: 'pos' });
        } else if (buildType === 'incubator') {
          const mins = Math.round(bp.incubationTime / 60);
          rows.push({ lbl: 'Üretim', val: `1 Birey / ${mins} dk`, cls: 'pos' });
          const inTxt = fmtList(bp.io.in, '', '/s');
          if (inTxt) rows.push({ lbl: 'Tüketim', val: inTxt, cls: 'neg' });
        } else {
          const outTxt = fmtList(bp.io && bp.io.out, '+', '/s');
          if (outTxt) rows.push({ lbl: 'Üretim', val: outTxt, cls: 'pos' });
          const inObj = { ...(bp.io && bp.io.in ? bp.io.in : {}) };
          if (!inObj.power && bp.basePowerUse) inObj.power = bp.basePowerUse;
          const inTxt = fmtList(inObj, '', '/s');
          if (inTxt) rows.push({ lbl: 'Tüketim', val: inTxt, cls: 'neg' });
        }

        if (bp.storage) {
          const storeTxt = fmtList(bp.storage, '+');
          if (storeTxt) rows.push({ lbl: 'Depolama', val: storeTxt, cls: 'store' });
        }

        const note = bp.specialistDesc ? `Görevli (0–${bp.maxSpecialists}): ${bp.specialistDesc}` : '';
        return `
          <div class="dt-head">
            <div class="dt-title-wrap">
              <span class="res-dot" style="background:${bp.accent}"></span>
              <span class="dt-title">${bp.name}</span>
            </div>
            <span class="dt-cost ${canAfford ? '' : 'insufficient'}">${cost}${costSuffix}</span>
          </div>
          <div class="dt-sub">${bp.recipe || ''}</div>
          <div class="dt-rows">
            ${rows.map((r) => `<div class="dt-row"><span class="dt-lbl">${r.lbl}</span><span class="dt-val ${r.cls || ''}">${r.val}</span></div>`).join('')}
          </div>
          ${note ? `<div class="dt-note">${note}</div>` : ''}
        `;
      }

      if (btn.id === 'btn-energy-menu') {
        const pCost = this.sim.getBuildingCost('power');
        const sCost = this.sim.getBuildingCost('solar');
        const wCost = this.sim.getBuildingCost('wind');
        return `
          <div class="dt-head">
            <div class="dt-title-wrap">
              <span class="res-dot" style="background:#facc15"></span>
              <span class="dt-title">Enerji Yapıları</span>
            </div>
          </div>
          <div class="dt-sub">Üretim ve gece batarya depolama yapıları</div>
          <div class="dt-rows">
            <div class="dt-row"><span class="dt-lbl">Enerji Kubbesi</span><span class="dt-val store">${pCost} Metal · +3/s · +280 Depo</span></div>
            <div class="dt-row"><span class="dt-lbl">Güneş Paneli</span><span class="dt-val pos">${sCost} Metal · +9.5/s (gündüz)</span></div>
            <div class="dt-row"><span class="dt-lbl">Rüzgar Türbini</span><span class="dt-val pos">${wCost} Metal · +3.6–7.0/s</span></div>
          </div>
        `;
      }

      if (tool === 'tunnel') {
        return `
          <div class="dt-head">
            <div class="dt-title-wrap"><span class="dt-title">Basınçlı Tünel</span></div>
            <span class="dt-cost">${TUNNEL.MIN_METAL}+ Metal</span>
          </div>
          <div class="dt-sub">İki kubbe arasında enerji, basınç ve kaynak hattı kurar.</div>
          <div class="dt-rows">
            <div class="dt-row"><span class="dt-lbl">Maliyet</span><span class="dt-val">${TUNNEL.METAL_PER_100PX} Metal / 100m (en az ${TUNNEL.MIN_METAL})</span></div>
            <div class="dt-row"><span class="dt-lbl">Maks. Uzunluk</span><span class="dt-val">${MC.Config.WORLD.MAX_TUNNEL_LENGTH}m</span></div>
          </div>
        `;
      }

      if (tool === 'demolish') {
        return `
          <div class="dt-head">
            <div class="dt-title-wrap"><span class="dt-title">Yık / Sök</span></div>
            <span class="dt-cost">%50 İade</span>
          </div>
          <div class="dt-sub">Kubbe, güneş paneli, türbin veya tünelleri kaldırır.</div>
          <div class="dt-rows">
            <div class="dt-row"><span class="dt-lbl">Geri İade</span><span class="dt-val pos">%50 Metal (bağlı tüneller dahil)</span></div>
          </div>
        `;
      }

      if (btn.id === 'btn-robots') {
        const maxBots = ROBOT_BASE.maxRobots || 10;
        const atMax = s.robots.length >= maxBots;
        const botCost = this.sim.getRobotCost();
        const canAfford = metal >= botCost;
        return `
          <div class="dt-head">
            <div class="dt-title-wrap"><span class="dt-title">Robot Yönetimi</span></div>
            <span class="dt-cost ${!atMax && !canAfford ? 'insufficient' : ''}">${atMax ? 'MAX' : `${botCost} Metal`}</span>
          </div>
          <div class="dt-sub">Yüzeyden Buz ve Ham Metal toplar, panelleri temizler ve sızıntıları onarır.</div>
          <div class="dt-rows">
            <div class="dt-row"><span class="dt-lbl">Aktif Robot</span><span class="dt-val store">${s.robots.length} / ${maxBots}</span></div>
            <div class="dt-row"><span class="dt-lbl">Yeni Robot</span><span class="dt-val">${atMax ? 'Sınır Dolu' : `${botCost} Metal (Metal İşleme gerekli)`}</span></div>
          </div>
        `;
      }

      if (tool === 'select') {
        return `
          <div class="dt-head">
            <div class="dt-title-wrap"><span class="dt-title">Seç ve İncele</span></div>
          </div>
          <div class="dt-sub">Kubbelerin üretim/tüketimini incele, görevli ata veya tünel valflerini aç/kapat.</div>
          <div class="dt-note">İpucu: Merkez Üsse tıklayarak tüm koloni veri özetini açabilirsin.</div>
        `;
      }

      return '';
    }

    _showDockTooltip(btn) {
      const tip = document.getElementById('dock-tooltip');
      if (!tip) return;
      const energySub = document.getElementById('energy-submenu');
      if (btn.id === 'btn-energy-menu' && energySub && !energySub.classList.contains('hidden')) {
        this._hideDockTooltip();
        return;
      }
      const html = this._buildDockTooltipHtml(btn);
      if (!html) {
        this._hideDockTooltip();
        return;
      }
      tip.innerHTML = html;
      tip.classList.remove('hidden');

      const btnRect = btn.getBoundingClientRect();
      const tipW = tip.offsetWidth || 240;
      const tipH = tip.offsetHeight || 100;
      const rawCenter = btnRect.left + btnRect.width / 2;
      const clampedX = Math.max(tipW / 2 + 10, Math.min(window.innerWidth - tipW / 2 - 10, rawCenter));
      const topY = Math.max(10, btnRect.top - tipH - 12);

      tip.style.left = `${clampedX}px`;
      tip.style.top = `${topY}px`;
    }

    _isMobileLayout() {
      return window.innerWidth <= 768;
    }

    _closeMobilePanels() {
      const $ = (id) => document.getElementById(id);
      this.uiState.selectedDomeId = null;
      $('dome-card').classList.add('hidden');
      $('robot-panel').classList.add('hidden');
      $('crew-panel').classList.add('hidden');
      $('btn-robots').classList.remove('active');
    }

    _closeEnergySubmenu() {
      const sub = document.getElementById('energy-submenu');
      if (sub) sub.classList.add('hidden');
    }

    _closeTaskMenus(exceptEl = null) {
      document.querySelectorAll('.custom-select.open').forEach((el) => {
        if (el !== exceptEl) el.classList.remove('open', 'open-up');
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
      this._closeEnergySubmenu();
      $('end-modal').classList.add('hidden');
      this.renderer.camera.x = MC.Config.WORLD.WIDTH / 2;
      this.renderer.camera.y = MC.Config.WORLD.HEIGHT / 2;
      this.renderer.camera.zoom = this._isMobileLayout() ? 0.72 : 1.0;
      this.renderer._terrainBuilt = false;
      if (MC.saveNow) MC.saveNow();
    }

    setTool(tool, buildType = null) {
      this.uiState.tool = tool;
      this.uiState.buildType = buildType;
      this.uiState.tunnelFromId = null;
      this.uiState.demolishTarget = null;

      document.querySelectorAll('#bottom-dock .dock-btn[data-tool], #energy-submenu .dock-btn[data-tool]').forEach((b) => {
        const match =
          b.dataset.tool === tool && (b.dataset.build || null) === buildType;
        b.classList.toggle('active', match);
      });

      const energyBtn = document.getElementById('btn-energy-menu');
      if (energyBtn) {
        const isEnergyBuild = tool === 'build' && ['power', 'solar', 'wind'].includes(buildType);
        energyBtn.classList.toggle('active', isEnergyBuild);
      }

      this.canvas.classList.toggle(
        'build-cursor',
        tool === 'build' || tool === 'tunnel' || tool === 'demolish'
      );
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
          this._closeTaskMenus();
          this._closeEnergySubmenu();
          this._hideDockTooltip();
          this.setTool('select', null);
          this.uiState.selectedDomeId = null;
          document.getElementById('dome-card').classList.add('hidden');
          document.getElementById('robot-panel').classList.add('hidden');
          document.getElementById('crew-panel').classList.add('hidden');
          document.getElementById('guide-modal').classList.add('hidden');
          document.getElementById('btn-robots').classList.remove('active');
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
      window.addEventListener('blur', () => this._keys.clear());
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
        if (Date.now() - this._lastTouchTime < 500) return;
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
        if (Date.now() - this._lastTouchTime < 500) return;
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

        if (this.uiState.tool === 'demolish') {
          this.uiState.demolishTarget = this._findDemolishTarget(
            this.uiState.mouseWorld.x,
            this.uiState.mouseWorld.y,
            false
          );
          this.uiState.hoverValveId = null;
          c.classList.toggle('pointer-cursor', Boolean(this.uiState.demolishTarget));
          return;
        }
        this.uiState.demolishTarget = null;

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
        if (Date.now() - this._lastTouchTime < 500) return;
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
        this._handleCanvasClick(world.x, world.y, false);
      });

      // Touch controls: 1-finger pan/tap, 2-finger pinch-to-zoom + pan
      c.addEventListener(
        'touchstart',
        (e) => {
          this._lastTouchTime = Date.now();
          e.preventDefault();
          this._closeEnergySubmenu();
          this._closeTaskMenus();

          const rect = c.getBoundingClientRect();
          if (e.touches.length === 1) {
            const t = e.touches[0];
            this._touchMode = 'pan';
            this._dragMoved = false;
            this._dragStart = { x: t.clientX, y: t.clientY };
            this._touchStartPos = { x: t.clientX, y: t.clientY };
            this.uiState.mouseWorld = this.renderer.screenToWorld(t.clientX - rect.left, t.clientY - rect.top);
          } else if (e.touches.length >= 2) {
            const t0 = e.touches[0];
            const t1 = e.touches[1];
            this._touchMode = 'pinch';
            this._dragMoved = true;
            this._pinchDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY) || 1;
            this._pinchMid = {
              x: (t0.clientX + t1.clientX) / 2,
              y: (t0.clientY + t1.clientY) / 2,
            };
          }
        },
        { passive: false }
      );

      c.addEventListener(
        'touchmove',
        (e) => {
          this._lastTouchTime = Date.now();
          e.preventDefault();
          const rect = c.getBoundingClientRect();

          if (e.touches.length === 1 && this._touchMode === 'pan') {
            const t = e.touches[0];
            const totalDist = Math.hypot(
              t.clientX - this._touchStartPos.x,
              t.clientY - this._touchStartPos.y
            );
            if (totalDist > 9) this._dragMoved = true;
            if (this._dragMoved) {
              const dx = t.clientX - this._dragStart.x;
              const dy = t.clientY - this._dragStart.y;
              this.renderer.pan(dx, dy);
              this._dragStart = { x: t.clientX, y: t.clientY };
            }
            this.uiState.mouseWorld = this.renderer.screenToWorld(t.clientX - rect.left, t.clientY - rect.top);
          } else if (e.touches.length >= 2) {
            const t0 = e.touches[0];
            const t1 = e.touches[1];
            const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY) || 1;
            const mid = {
              x: (t0.clientX + t1.clientX) / 2,
              y: (t0.clientY + t1.clientY) / 2,
            };
            if (this._touchMode !== 'pinch') {
              this._touchMode = 'pinch';
              this._dragMoved = true;
              this._pinchDist = dist;
              this._pinchMid = mid;
              return;
            }
            const factor = dist / Math.max(1, this._pinchDist);
            this.renderer.pan(mid.x - this._pinchMid.x, mid.y - this._pinchMid.y);
            this.renderer.zoomByFactor(factor, mid.x - rect.left, mid.y - rect.top);
            this._pinchDist = dist;
            this._pinchMid = mid;
          }
        },
        { passive: false }
      );

      const endTouch = (e) => {
        this._lastTouchTime = Date.now();
        if (e.touches.length === 0) {
          if (this._touchMode === 'pan' && !this._dragMoved && e.changedTouches.length > 0) {
            const t = e.changedTouches[0];
            const rect = c.getBoundingClientRect();
            const world = this.renderer.screenToWorld(t.clientX - rect.left, t.clientY - rect.top);
            this.uiState.mouseWorld = world;
            this._handleCanvasClick(world.x, world.y, true);
          }
          this._touchMode = null;
          this._dragMoved = false;
        } else if (e.touches.length === 1 && this._touchMode === 'pinch') {
          // Transition smoothly back to pan after lifting one finger, without triggering a tap
          const t = e.touches[0];
          this._touchMode = 'pan';
          this._dragMoved = true;
          this._dragStart = { x: t.clientX, y: t.clientY };
          this._touchStartPos = { x: t.clientX, y: t.clientY };
        }
      };
      c.addEventListener('touchend', endTouch, { passive: false });
      c.addEventListener('touchcancel', () => {
        this._touchMode = null;
        this._dragMoved = false;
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

    _hitTestDome(wx, wy, isTouch = false) {
      const pad = isTouch ? Math.max(10, 14 / this.renderer.camera.zoom) : 6;
      for (const d of this.sim.state.domes) {
        if (Math.hypot(d.x - wx, d.y - wy) <= d.radius + pad) return d;
      }
      return null;
    }

    _hitTestValve(wx, wy, isTouch = false) {
      const hitR = isTouch ? Math.max(18, 24 / this.renderer.camera.zoom) : 13;
      for (const t of this.sim.state.tunnels) {
        const a = this.sim.getDome(t.fromId);
        const b = this.sim.getDome(t.toId);
        if (!a || !b) continue;
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        if (Math.hypot(mx - wx, my - wy) <= hitR) return t;
      }
      return null;
    }

    _hitTestExternal(wx, wy, isTouch = false) {
      const pad = isTouch ? Math.max(12, 16 / this.renderer.camera.zoom) : 8;
      for (const ext of this.sim.state.externals) {
        const bp = MC.Config.BUILDINGS[ext.type];
        const r = (ext.radius || (bp && bp.radius) || 20) + pad;
        if (Math.hypot(ext.x - wx, ext.y - wy) <= r) return ext;
      }
      return null;
    }

    _hitTestTunnelLine(wx, wy, isTouch = false) {
      const hitDist = isTouch ? Math.max(14, 18 / this.renderer.camera.zoom) : 10;
      for (const t of this.sim.state.tunnels) {
        const a = this.sim.getDome(t.fromId);
        const b = this.sim.getDome(t.toId);
        if (!a || !b) continue;
        const vx = b.x - a.x;
        const vy = b.y - a.y;
        const lenSq = vx * vx + vy * vy || 1;
        const proj = Math.max(0, Math.min(1, ((wx - a.x) * vx + (wy - a.y) * vy) / lenSq));
        const px = a.x + proj * vx;
        const py = a.y + proj * vy;
        if (Math.hypot(wx - px, wy - py) <= hitDist) return t;
      }
      return null;
    }

    _findDemolishTarget(wx, wy, isTouch = false) {
      const ext = this._hitTestExternal(wx, wy, isTouch);
      if (ext) return { kind: 'external', entity: ext };
      const dome = this._hitTestDome(wx, wy, isTouch);
      if (dome) return { kind: 'dome', entity: dome };
      const tunnel = this._hitTestTunnelLine(wx, wy, isTouch);
      if (tunnel) return { kind: 'tunnel', entity: tunnel };
      return null;
    }

    _handleCanvasClick(wx, wy, isTouch = false) {
      const { tool, buildType } = this.uiState;

      if (tool === 'demolish') {
        const tgt = this._findDemolishTarget(wx, wy, isTouch);
        if (!tgt) return;
        let res;
        if (tgt.kind === 'external') {
          res = this.sim.demolishExternal(tgt.entity.id);
        } else if (tgt.kind === 'dome') {
          res = this.sim.demolishDome(tgt.entity.id);
          if (res.ok) {
            if (this.uiState.tunnelFromId === tgt.entity.id) {
              this.uiState.tunnelFromId = null;
            }
            if (this.uiState.selectedDomeId === tgt.entity.id) {
              this.uiState.selectedDomeId = null;
              document.getElementById('dome-card').classList.add('hidden');
            }
          }
        } else if (tgt.kind === 'tunnel') {
          res = this.sim.demolishTunnel(tgt.entity.id);
        }
        if (res && !res.ok) {
          this._toast(res.reason);
        } else {
          this.uiState.demolishTarget = null;
          this.updateHUD();
        }
        return;
      }

      if (tool === 'build' && buildType) {
        const res = this.sim.buildBuilding(buildType, wx, wy);
        if (!res.ok) {
          this._toast(res.reason);
        } else if (res.entity && MC.Config.BUILDINGS[buildType].category === 'dome') {
          this.uiState.selectedDomeId = res.entity.id;
          this.setTool('select', null);
          this._openDomeCard();
        }
        return;
      }

      if (tool === 'tunnel') {
        const dome = this._hitTestDome(wx, wy, isTouch);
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
      const valve = this._hitTestValve(wx, wy, isTouch);
      if (valve) {
        this.sim.toggleValve(valve.id);
        return;
      }

      const dome = this._hitTestDome(wx, wy, isTouch);
      if (dome) {
        this.uiState.selectedDomeId = dome.id;
        this._openDomeCard();
      } else {
        this.uiState.selectedDomeId = null;
        document.getElementById('dome-card').classList.add('hidden');
      }
    }

    _openDomeCard() {
      if (this._isMobileLayout()) {
        document.getElementById('robot-panel').classList.add('hidden');
        document.getElementById('crew-panel').classList.add('hidden');
        document.getElementById('btn-robots').classList.remove('active');
      }
      this.updateDomeCard();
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
      const popTrendEl = $('trend-pop');
      if (popTrendEl) {
        const popNet = (s.telemetry.popBirthRate || 0) - (s.telemetry.popDeathRate || 0);
        if (popNet < -0.0001) {
          popTrendEl.textContent = '▼';
          popTrendEl.className = 'res-trend down';
        } else if (popNet > 0.0001) {
          popTrendEl.textContent = '▲';
          popTrendEl.className = 'res-trend up';
        } else {
          popTrendEl.textContent = '';
          popTrendEl.className = 'res-trend';
        }
      }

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
      if (this._hoveredDockBtn && !$('dock-tooltip').classList.contains('hidden')) {
        this._showDockTooltip(this._hoveredDockBtn);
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
      if (d.type === 'incubator' && d.incubating && this.sim.state.embryos <= 0 && this.sim.state.population < 2) {
        alertsEl.innerHTML += `<div class="dc-alert-chip warn">Yetiştirme için en az 2 birey veya embriyo gerekli.</div>`;
      }
      if (d.missingInput) {
        const resMeta = RESOURCES[d.missingInput] || { label: d.missingInput };
        if (d.type === 'incubator' && d.reserveNeeded > 0 && (this.sim.state.resources[d.missingInput] || 0) >= 1) {
          const isRunning = (d.ratesOut.pop || 0) > 0.001;
          const msg = isRunning
            ? `Düşük hız — Koloni rezervi korunuyor: ${resMeta.label} (${d.reserveNeeded}+)`
            : `Koloni rezervi bekleniyor: ${resMeta.label} (${d.reserveNeeded}+ gerekli)`;
          alertsEl.innerHTML += `<div class="dc-alert-chip warn">${msg}</div>`;
        } else {
          alertsEl.innerHTML += `<div class="dc-alert-chip warn">Hammadde yetersiz: ${resMeta.label}</div>`;
        }
      }

      // Hub shows full Colony Analytics; other domes show their focused Input / Output
      const isHub = d.type === 'hub';
      $('dc-io-section').classList.toggle('hidden', isHub);
      $('dc-hub-overview').classList.toggle('hidden', !isHub);

      if (isHub) {
        const s = this.sim.state;
        const tableEl = $('hub-res-table');
        const keys = ['power', 'water', 'food', 'ice', 'rawMetal', 'metal'];
        const rowsHtml = keys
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
            const consVal = s.telemetry.cons[k] || 0;
            const safeNet = Math.abs(net) < 0.05 ? 0 : net;
            const netTxt =
              k === 'ice' || k === 'rawMetal'
                ? consVal > 0.05
                  ? `−${consVal.toFixed(1)}/s`
                  : '0.0/s'
                : `${sign}${safeNet.toFixed(1)}/s`;
            return `<div class="hub-res-row">
              <span class="hub-res-name">${renderResourceIcon(k, meta.color)}${meta.label}</span>
              <span class="hub-res-stock">${val}/${cap}</span>
              <span class="hub-res-net ${cls}">${netTxt}</span>
            </div>`;
          })
          .join('');

        const popNetPerMin =
          ((s.telemetry.popBirthRate || 0) - (s.telemetry.popDeathRate || 0)) * 60;
        const popCls = popNetPerMin > 0.005 ? 'pos' : popNetPerMin < -0.005 ? 'neg' : 'flat';
        const popSign = popNetPerMin > 0.005 ? '+' : '';
        const popValStr =
          Math.abs(popNetPerMin) < 1 && Math.abs(popNetPerMin) > 0.005
            ? popNetPerMin.toFixed(2)
            : popNetPerMin.toFixed(1);
        const activeInc = s.telemetry.activeIncubators || 0;
        const nextSec = s.telemetry.nextBirthSec;
        const waitingInc = s.domes.filter(
          (d) => d.type === 'incubator' && d.connected && d.enabled && d.incubating && d.missingInput
        );
        let popDetailHtml = '';
        if (s.crisis && s.crisis.active) {
          popDetailHtml = `<div class="hub-pop-sub"><span>Kaynak yetersiz</span><span style="color:#f87171">Kayıp riski</span></div>`;
        } else if (activeInc > 0 && nextSec !== null && isFinite(nextSec)) {
          const totalSecs = Math.max(0, Math.ceil(nextSec));
          const mins = Math.floor(totalSecs / 60);
          const secs = totalSecs % 60;
          const etaTxt = mins > 0 ? `${mins}dk ${secs}s` : `${secs}s`;
          popDetailHtml = `<div class="hub-pop-sub"><span>${activeInc} aktif kuluçka</span><span>Sonraki: ~${etaTxt}</span></div>`;
        } else if (waitingInc.length > 0) {
          const sample = waitingInc[0];
          const resMeta = RESOURCES[sample.missingInput] || { label: sample.missingInput };
          const reqTxt = sample.reserveNeeded > 0 ? `${resMeta.label} (${sample.reserveNeeded}+)` : resMeta.label;
          popDetailHtml = `<div class="hub-pop-sub"><span>Kuluçkalar beklemede</span><span style="color:#fbbf24">${reqTxt} gerekli</span></div>`;
        }
        const popRowHtml = `<div class="hub-res-row hub-pop-row">
          <span class="hub-res-name">${renderResourceIcon('pop', '#c084fc')}Nüfus</span>
          <span class="hub-res-stock">${s.population} kişi</span>
          <span class="hub-res-net ${popCls}">${popSign}${popValStr}/dk</span>
        </div>${popDetailHtml}`;

        tableEl.innerHTML = rowsHtml + popRowHtml;

        const adviceEl = $('hub-advice');
        if (adviceEl) {
          const tips = this._computeHubAdvice();
          adviceEl.innerHTML = tips
            .map((t) => `<div class="advice-item ${t.level}">${t.text}</div>`)
            .join('');
        }
      } else {
        const renderIO = (obj, sign, isIncubatorOut = false) => {
          const entries = Object.entries(obj).filter(([, v]) => v > 0.005);
          if (entries.length === 0) {
            if (isIncubatorOut) {
              return `<div class="io-item" style="opacity:0.65">${renderResourceIcon('pop', '#c084fc')}<span class="io-name">Yeni Birey</span><span class="io-val">+0.0/dk</span></div>`;
            }
            return '<span style="color:#64748b;font-size:11px">—</span>';
          }
          return entries
            .map(([k, v]) => {
              if (k === 'pop') {
                return `<div class="io-item">${renderResourceIcon('pop', '#c084fc')}<span class="io-name">Yeni Birey</span><span class="io-val">${sign}${v.toFixed(1)}/dk</span></div>`;
              }
              const meta = RESOURCES[k] || { label: k, color: '#cbd5e1' };
              return `<div class="io-item">${renderResourceIcon(k, meta.color)}<span class="io-name">${meta.label}</span><span class="io-val">${sign}${v.toFixed(1)}/s</span></div>`;
            })
            .join('');
        };
        $('dc-in').innerHTML = renderIO(d.ratesIn, '−');
        $('dc-out').innerHTML = renderIO(d.ratesOut, '+', d.type === 'incubator');
      }

      // Specialist Row
      const minSpec = bp.minSpecialists || 0;
      $('dc-spec-role').textContent = `${bp.specialistRole} Görevlisi`;
      $('dc-spec-desc').textContent = bp.specialistDesc;
      $('dc-spec-count').textContent = `${d.specialists}/${bp.maxSpecialists}`;
      $('dc-spec-minus').disabled = d.specialists <= minSpec;
      $('dc-spec-plus').disabled = d.specialists >= bp.maxSpecialists || this.sim.getIdleSpecialists() <= 0;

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
      const repairBtn = $('dc-repair');
      repairBtn.classList.toggle('hidden', !d.leaking);
      repairBtn.disabled = this.sim.state.resources.metal < 3;
      const toggleBtn = $('dc-toggle');
      toggleBtn.classList.toggle('hidden', d.type === 'hub');
      toggleBtn.textContent = d.enabled ? 'Sistemi Kapat' : 'Sistemi Aç';

      const demolishBtn = $('dc-demolish');
      if (demolishBtn) {
        demolishBtn.classList.toggle('hidden', isHub);
        if (!isHub) {
          const refund = this.sim.getDomeDemolishRefund(d.id);
          demolishBtn.textContent = `Yık (+${refund})`;
        }
      }

      const openCrewBtn = $('dc-open-crew');
      if (openCrewBtn) {
        openCrewBtn.classList.toggle('hidden', !isHub);
      }
      const openGuideBtn = $('btn-open-guide');
      if (openGuideBtn) {
        openGuideBtn.classList.toggle('hidden', !isHub);
      }
    }

    _computeHubAdvice() {
      const s = this.sim.state;
      const tips = [];
      const add = (level, text) => {
        if (tips.length < 2) tips.push({ level, text });
      };

      const powerNet = (s.telemetry.powerGen || 0) - (s.telemetry.powerUse || 0);
      const waterNet = (s.telemetry.prod.water || 0) - (s.telemetry.cons.water || 0);
      const foodNet = (s.telemetry.prod.food || 0) - (s.telemetry.cons.food || 0);
      const powerRatio = s.resources.power / Math.max(1, s.caps.power);
      const idle = this.sim.getIdleSpecialists();
      const hub = s.domes[0];

      if (s.domes.some((d) => d.leaking)) {
        add('danger', 'Basınç sızıntısı var! Sızıntılı kubbenin tünel valfini kapat veya onar.');
      }
      if (s.domes.some((d) => d.connected && d.frozen)) {
        add('danger', 'Kubbeler donuyor! Enerji Kubbesi (batarya) veya Rüzgar Türbini ekle.');
      }
      if (s.resources.water < 10 || waterNet < -0.5) {
        if (s.resources.ice < 10) {
          add('danger', 'Su ve Buz kritik! Robotlara "Buz Topla" görevi ver veya yeni robot üret.');
        } else {
          add('danger', 'Su açığı var! Yeni Su Kubbesi kur veya Su kubbelerine görevli ata.');
        }
      }
      if (s.resources.food < 10 || foodNet < -0.5) {
        if ((s.telemetry.activeIncubators || 0) > 0 && s.resources.food < 25) {
          add('danger', 'Gıda açığı var! Kuluçkaları duraklatıp yeni Tarım Kubbesi ekle.');
        } else {
          add('danger', 'Gıda açığı var! Yeni Tarım Kubbesi kur veya Tarım kubbelerine görevli ata.');
        }
      }

      if (powerNet < -1 || powerRatio < 0.25) {
        if (s.env.sunlight < 0.1) {
          add('warn', 'Gece batarya düşüyor; Enerji Kubbesi veya Rüzgar Türbini ekle.');
        } else {
          add('warn', 'Enerji açığı var; Güneş Paneli veya Rüzgar Türbini kur.');
        }
      }
      const activeInc = s.telemetry.activeIncubators || 0;
      const waitingIncFood = s.domes.find(
        (d) => d.type === 'incubator' && d.connected && d.enabled && d.incubating && d.missingInput === 'food'
      );
      if (waitingIncFood) {
        const req = waitingIncFood.reserveNeeded > 0 ? ` (${waitingIncFood.reserveNeeded}+ gerekli)` : '';
        const msg =
          activeInc === 0
            ? `Nüfus artışı durdu: Kuluçkalar gıda rezervi bekliyor${req}. Yeni Tarım Kubbesi kur.`
            : `Kuluçkalar gıda rezervi sınırında yavaş çalışıyor${req}; yeni Tarım Kubbesi ekle.`;
        add('warn', msg);
      }
      const waitingIncWater = s.domes.find(
        (d) => d.type === 'incubator' && d.connected && d.enabled && d.incubating && d.missingInput === 'water'
      );
      if (waitingIncWater) {
        const req = waitingIncWater.reserveNeeded > 0 ? ` (${waitingIncWater.reserveNeeded}+ gerekli)` : '';
        const msg =
          activeInc === 0
            ? `Nüfus artışı durdu: Kuluçkalar su rezervi bekliyor${req}. Yeni Su Kubbesi kur.`
            : `Kuluçkalar su rezervi sınırında yavaş çalışıyor${req}; yeni Su Kubbesi ekle.`;
        add('warn', msg);
      }
      if (s.resources.ice < 15 && s.domes.some((d) => d.type === 'water' && d.missingInput === 'ice')) {
        add('warn', 'Su kubbeleri Buz bekliyor; robotları "Buz Topla" moduna al.');
      }
      if (s.resources.rawMetal < 15 && s.domes.some((d) => d.type === 'fab' && d.missingInput === 'rawMetal')) {
        add('warn', 'Metal İşleme hammadde bekliyor; robotlara "Ham Metal Topla" görevi ver.');
      }
      if (s.externals.some((e) => e.type === 'solar' && e.dust > 45)) {
        add('warn', 'Güneş panelleri tozlandı; bir robota "Temizlik / Onarım" görevi verebilirsin.');
      }
      if (s.domes.some((d) => d.type !== 'hub' && !d.connected && !d.leaking)) {
        add('warn', 'Ağdan kopuk kubbe var; tünel valfini açarak bağlantıyı sağla.');
      }

      if (this.sim.canAutoAssignCrew() && !s.autoAssignCrew && idle >= 3) {
        add('info', 'Merkez Üs 5/5! Görevliler panelinden Oto Görevlendirme\'yi açabilirsin.');
      } else if (hub && hub.specialists < (MC.Config.BUILDINGS.hub.maxSpecialists || 5) && idle > 0) {
        add('info', 'Merkez Üs\'e görevli atayarak robot hızını artır (5/5\'te Oto Görevlendirme açılır).');
      } else if (idle > 0 && s.domes.some((d) => d.type !== 'hub' && d.connected && d.specialists < MC.Config.BUILDINGS[d.type].maxSpecialists)) {
        add('info', `${idle} boşta görevli var; Görevliler panelinden üretim kubbelerine ata.`);
      }

      if (tips.length === 0) {
        if (s.stage === 1) {
          add('info', 'Su ve Enerji kubbelerini kurarak gece-gündüz yaşam dengesini sağla.');
        } else if (s.stage === 2) {
          add('info', 'Tarım ve Metal İşleme kubbeleriyle üretim zincirini tamamla.');
        } else if (s.stage === 3) {
          add('info', 'Kuluçka Kubbesi kurup yeni koloni bireyleri yetiştirmeye başla.');
        } else {
          add('good', 'Koloni dengede! Yeni kubbeler kurabilir veya robotlarını Sv.10\'a yükseltebilirsin.');
        }
      }

      return tips;
    }

    renderRobotPanel() {
      const s = this.sim.state;
      const $ = (id) => document.getElementById(id);
      const hasFab = this.sim.hasFabDome();
      const { ROBOT_BASE } = MC.Config;
      const maxBots = ROBOT_BASE.maxRobots || 10;
      const maxLvl = ROBOT_BASE.maxLevel || 10;
      const atMaxBots = s.robots.length >= maxBots;

      $('rp-count').textContent = s.robots.length;
      const maxEl = $('rp-max');
      if (maxEl) maxEl.textContent = maxBots;

      const buildBtn = $('rp-build-bot');
      const botCost = this.sim.getRobotCost();
      buildBtn.textContent = atMaxBots ? 'Sınır Dolu (10/10)' : `+ Yeni Robot (${botCost} Metal)`;
      buildBtn.disabled = !hasFab || atMaxBots || s.resources.metal < botCost;

      const fabNote = $('rp-fab-note');
      if (fabNote) {
        fabNote.textContent = hasFab ? '' : 'Robot üretimi ve yükseltme için aktif Metal İşleme kubbesi gerekli.';
        fabNote.style.display = hasFab ? 'none' : 'block';
      }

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

          const top = document.createElement('div');
          top.className = 'robot-row-top';
          top.innerHTML = `
            <div class="robot-title-wrap">
              <span class="robot-name">${bot.name}</span>
              <span class="robot-lvl-badge" data-role="level"></span>
            </div>
            <span class="robot-status-pill" data-role="state"></span>
          `;

          const statsLine = document.createElement('div');
          statsLine.className = 'robot-stats-line';
          statsLine.dataset.role = 'stats';

          const actions = document.createElement('div');
          actions.className = 'robot-row-actions';

          const dropdown = document.createElement('div');
          dropdown.className = 'custom-select';
          dropdown.dataset.role = 'task-dropdown';

          const curTask = MC.Config.ROBOT_TASKS[bot.taskMode] || MC.Config.ROBOT_TASKS.auto;
          const ddBtn = document.createElement('button');
          ddBtn.type = 'button';
          ddBtn.className = 'custom-select-btn';
          ddBtn.innerHTML = `<span data-role="dd-label">${curTask.label}</span><span class="custom-select-chevron">▾</span>`;

          const ddMenu = document.createElement('div');
          ddMenu.className = 'custom-select-menu';

          for (const t of Object.values(MC.Config.ROBOT_TASKS)) {
            const optBtn = document.createElement('button');
            optBtn.type = 'button';
            optBtn.className = 'custom-select-opt';
            optBtn.dataset.taskId = t.id;
            if (bot.taskMode === t.id) optBtn.classList.add('selected');
            optBtn.innerHTML = `<span>${t.label}</span><span class="opt-check">✓</span>`;
            optBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              this.sim.setRobotTask(bot.id, t.id);
              ddBtn.querySelector('[data-role="dd-label"]').textContent = t.label;
              ddMenu.querySelectorAll('.custom-select-opt').forEach((o) => {
                o.classList.toggle('selected', o.dataset.taskId === t.id);
              });
              dropdown.classList.remove('open', 'open-up');
            });
            ddMenu.appendChild(optBtn);
          }

          ddBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const willOpen = !dropdown.classList.contains('open');
            this._closeTaskMenus(dropdown);
            if (willOpen) {
              const panelRect = $('robot-panel').getBoundingClientRect();
              const btnRect = ddBtn.getBoundingClientRect();
              const spaceBelow = panelRect.bottom - btnRect.bottom;
              dropdown.classList.toggle('open-up', spaceBelow < 140);
              dropdown.classList.add('open');
            } else {
              dropdown.classList.remove('open', 'open-up');
            }
          });

          dropdown.appendChild(ddBtn);
          dropdown.appendChild(ddMenu);

          const upgBtn = document.createElement('button');
          upgBtn.className = 'action-btn small robot-upg-btn';
          upgBtn.dataset.role = 'upg-btn';
          upgBtn.addEventListener('click', () => {
            const res = this.sim.upgradeRobot(bot.id);
            if (!res.ok) this._toast(res.reason);
            this.renderRobotPanel();
          });

          actions.appendChild(dropdown);
          actions.appendChild(upgBtn);

          row.appendChild(top);
          row.appendChild(statsLine);
          row.appendChild(actions);
          listEl.appendChild(row);
        }
      }

      // In-place updates for robot status, stats, level & upgrade button (never touches focused <select>)
      for (const bot of s.robots) {
        const row = listEl.querySelector(`.robot-row[data-bot-id="${bot.id}"]`);
        if (!row) continue;
        const lvl = Number.isFinite(bot.level) ? bot.level : 1;
        const maxed = lvl >= maxLvl;
        const upgCost = this.sim.getRobotUpgradeCost(bot);
        const stats = this.sim.getRobotStats(bot);
        const speedMult = (
          (1 + (lvl - 1) * (ROBOT_BASE.speedPerLevel || 0.12)) *
          this.sim.getControlBonus()
        ).toFixed(1);
        const mineMult = (1 + (lvl - 1) * (ROBOT_BASE.minePerLevel || 0.18)).toFixed(1);

        const lvlEl = row.querySelector('[data-role="level"]');
        if (lvlEl) {
          lvlEl.textContent = maxed ? `MAX · Sv.${lvl}` : `Seviye ${lvl}/${maxLvl}`;
          lvlEl.classList.toggle('maxed', maxed);
        }

        const stLabel = ROBOT_STATE_LABELS[bot.state] || bot.state;
        const cargoNow = bot.cargoAmount > 0.5
          ? ` (${Math.round(bot.cargoAmount)} ${bot.cargoType === 'ice' ? 'Buz' : 'Ham'})`
          : '';
        const stEl = row.querySelector('[data-role="state"]');
        if (stEl) stEl.textContent = `${stLabel}${cargoNow}`;

        const statsEl = row.querySelector('[data-role="stats"]');
        if (statsEl) {
          statsEl.innerHTML =
            `<span>Kargo <strong>${stats.cargoMax}</strong></span>` +
            `<span>Hız <strong>${speedMult}x</strong></span>` +
            `<span>Kazı <strong>${mineMult}x</strong></span>`;
        }

        const upgBtn = row.querySelector('[data-role="upg-btn"]');
        if (upgBtn) {
          upgBtn.textContent = maxed ? 'Maksimum Seviye' : `Yükselt · ${upgCost} Metal`;
          upgBtn.classList.toggle('maxed', maxed);
          upgBtn.disabled = maxed || !hasFab || s.resources.metal < upgCost;
        }
      }
    }

    renderCrewPanel() {
      const s = this.sim.state;
      const $ = (id) => document.getElementById(id);

      $('cp-total').textContent = s.population;
      $('cp-idle').textContent = this.sim.getIdleSpecialists();

      const autoCrewBtn = $('cp-auto-crew');
      if (autoCrewBtn) {
        const showAuto = this.sim.canAutoAssignCrew();
        autoCrewBtn.classList.toggle('hidden', !showAuto);
        if (showAuto) {
          const on = Boolean(s.autoAssignCrew);
          autoCrewBtn.classList.toggle('primary', on);
          autoCrewBtn.textContent = on ? '⚡ Oto Görevlendirme: Açık' : '⚡ Oto Görevlendirme: Kapalı';
        }
      }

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
        const minSpec = bp.minSpecialists || 0;
        const row = listEl.querySelector(`.crew-row[data-dome-id="${d.id}"]`);
        if (!row) continue;
        const cntEl = row.querySelector('[data-role="count"]');
        if (cntEl) cntEl.textContent = `${d.specialists}/${bp.maxSpecialists}`;
        const minusBtn = row.querySelector('.step-btn[data-act="-1"]');
        const plusBtn = row.querySelector('.step-btn[data-act="1"]');
        if (minusBtn) minusBtn.disabled = d.specialists <= minSpec;
        if (plusBtn) plusBtn.disabled = d.specialists >= bp.maxSpecialists || this.sim.getIdleSpecialists() <= 0;
      }
    }
  }

  MC.UIController = UIController;
})(window);
