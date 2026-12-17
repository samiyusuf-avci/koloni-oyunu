(function (global) {
  'use strict';

  const MC = (global.MarsColony = global.MarsColony || {});

  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);

      // Camera state (world coordinates at screen center)
      this.camera = {
        x: MC.Config.WORLD.WIDTH / 2,
        y: MC.Config.WORLD.HEIGHT / 2,
        zoom: 1.0,
      };

      // Offscreen static terrain cache
      this._terrainCanvas = null;
      this._terrainBuilt = false;

      // Ambient storm wind particles (purely visual)
      this._stormParticles = [];
      for (let i = 0; i < 90; i++) {
        this._stormParticles.push({
          x: Math.random(),
          y: Math.random(),
          len: 28 + Math.random() * 65,
          speed: 0.45 + Math.random() * 0.55,
          alpha: 0.15 + Math.random() * 0.35,
        });
      }

      this.resize();
    }

    resize() {
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = this.canvas.getBoundingClientRect();
      this.width = rect.width || window.innerWidth;
      this.height = rect.height || window.innerHeight;
      this.canvas.width = Math.round(this.width * this.dpr);
      this.canvas.height = Math.round(this.height * this.dpr);
    }

    screenToWorld(sx, sy) {
      return {
        x: (sx - this.width / 2) / this.camera.zoom + this.camera.x,
        y: (sy - this.height / 2) / this.camera.zoom + this.camera.y,
      };
    }

    worldToScreen(wx, wy) {
      return {
        x: (wx - this.camera.x) * this.camera.zoom + this.width / 2,
        y: (wy - this.camera.y) * this.camera.zoom + this.height / 2,
      };
    }

    pan(dxScreen, dyScreen) {
      const { WORLD } = MC.Config;
      this.camera.x -= dxScreen / this.camera.zoom;
      this.camera.y -= dyScreen / this.camera.zoom;
      this.camera.x = Math.max(180, Math.min(WORLD.WIDTH - 180, this.camera.x));
      this.camera.y = Math.max(180, Math.min(WORLD.HEIGHT - 180, this.camera.y));
    }

    zoomAt(delta, sx, sy) {
      const factor = delta > 0 ? 0.9 : 1.11;
      this.zoomByFactor(factor, sx, sy);
    }

    zoomByFactor(factor, sx, sy) {
      const before = this.screenToWorld(sx, sy);
      this.camera.zoom = Math.max(0.38, Math.min(1.85, this.camera.zoom * factor));
      const after = this.screenToWorld(sx, sy);
      this.camera.x += before.x - after.x;
      this.camera.y += before.y - after.y;
      const { WORLD } = MC.Config;
      this.camera.x = Math.max(180, Math.min(WORLD.WIDTH - 180, this.camera.x));
      this.camera.y = Math.max(180, Math.min(WORLD.HEIGHT - 180, this.camera.y));
    }

    _buildTerrainCache(state) {
      const { WORLD } = MC.Config;
      const off = document.createElement('canvas');
      off.width = WORLD.WIDTH;
      off.height = WORLD.HEIGHT;
      const ctx = off.getContext('2d');

      // Base minimalist Mars rust gradient
      const grad = ctx.createRadialGradient(
        WORLD.WIDTH * 0.5,
        WORLD.HEIGHT * 0.5,
        120,
        WORLD.WIDTH * 0.5,
        WORLD.HEIGHT * 0.5,
        WORLD.WIDTH * 0.72
      );
      grad.addColorStop(0, '#964732');
      grad.addColorStop(0.55, '#823b29');
      grad.addColorStop(1, '#682d1f');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, WORLD.WIDTH, WORLD.HEIGHT);

      // Subtle minimalist topographic contour rings
      ctx.strokeStyle = 'rgba(255, 215, 190, 0.045)';
      ctx.lineWidth = 1.5;
      for (let r = 180; r < 1400; r += 110) {
        ctx.beginPath();
        ctx.ellipse(
          WORLD.WIDTH / 2 + Math.sin(r) * 60,
          WORLD.HEIGHT / 2 + Math.cos(r) * 40,
          r * 1.18,
          r * 0.85,
          0.18,
          0,
          Math.PI * 2
        );
        ctx.stroke();
      }

      // Minimalist craters (soft dark inner rim, faint sunlit outer highlight)
      for (const c of state.craters) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(62, 22, 14, ${0.22 * c.depth})`;
        ctx.fill();

        // Inner crescent shadow
        ctx.beginPath();
        ctx.arc(c.x + c.r * 0.09, c.y + c.r * 0.09, c.r * 0.88, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(138, 63, 44, ${0.35 * c.depth})`;
        ctx.fill();

        // Subtle rim highlight
        ctx.beginPath();
        ctx.arc(c.x, c.y, c.r, -Math.PI * 0.85, -Math.PI * 0.15);
        ctx.strokeStyle = `rgba(245, 185, 155, ${0.18 * c.depth})`;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      }

      // Subtle engineering coordinate grid (very faint)
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.025)';
      ctx.lineWidth = 1;
      for (let x = 0; x <= WORLD.WIDTH; x += 120) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, WORLD.HEIGHT);
        ctx.stroke();
      }
      for (let y = 0; y <= WORLD.HEIGHT; y += 120) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(WORLD.WIDTH, y);
        ctx.stroke();
      }

      this._terrainCanvas = off;
      this._terrainBuilt = true;
    }

    render(state, sim, uiState, frameDt) {
      if (!this._terrainBuilt) {
        this._buildTerrainCache(state);
      }

      const ctx = this.ctx;
      ctx.save();
      ctx.scale(this.dpr, this.dpr);

      // Clear background
      ctx.fillStyle = '#4e2015';
      ctx.fillRect(0, 0, this.width, this.height);

      // Camera transform
      ctx.save();
      ctx.translate(this.width / 2, this.height / 2);
      ctx.scale(this.camera.zoom, this.camera.zoom);
      ctx.translate(-this.camera.x, -this.camera.y);

      // 1. Static Mars Terrain
      ctx.drawImage(this._terrainCanvas, 0, 0);

      // 2. Rover Tire Tracks
      this._drawTracks(ctx, state);

      // 3. Surface Deposits (Ice & Minerals)
      this._drawDeposits(ctx, state);

      // 4. External power cables (thin subtle lines to nearest dome)
      this._drawExternalCables(ctx, state, sim);

      // 5. Pressurized Glass Tunnels & Resource Flow Particles
      this._drawTunnels(ctx, state, sim, uiState);

      // 6. External Structures (Solar Panels & Wind Turbines)
      this._drawExternals(ctx, state);

      // 7. Geometric Domes + Integrated Shuttle
      this._drawDomes(ctx, state, uiState);

      // 8. Autonomous Surface Robots
      this._drawRobots(ctx, state);

      // 9. Interactive Build / Tunnel Ghost Preview
      this._drawInteractionPreview(ctx, state, sim, uiState);

      // 10. Floating world alerts
      this._drawWorldAlerts(ctx, state);

      ctx.restore();

      // 11. Screen-space Day/Night lighting & Dust Storm atmosphere
      this._drawAtmosphere(ctx, state, frameDt);

      ctx.restore();
    }

    _drawTracks(ctx, state) {
      for (const tr of state.tracks) {
        ctx.save();
        ctx.translate(tr.x, tr.y);
        ctx.rotate(tr.angle);
        ctx.fillStyle = `rgba(54, 19, 12, ${tr.alpha})`;
        ctx.fillRect(-3, -5.5, 6, 2.2);
        ctx.fillRect(-3, 3.3, 6, 2.2);
        ctx.restore();
      }
    }

    _drawDeposits(ctx, state) {
      for (const dep of state.deposits) {
        if (dep.amount <= 0) continue;
        const ratio = Math.max(0.25, dep.amount / dep.maxAmount);
        const r = dep.radius * (0.55 + 0.45 * ratio);

        ctx.save();
        ctx.translate(dep.x, dep.y);

        // Soft shadow
        ctx.beginPath();
        ctx.arc(3, 4, r, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(35, 12, 8, 0.28)';
        ctx.fill();

        if (dep.type === 'ice') {
          // Geometric crystalline ice cluster
          ctx.beginPath();
          const sides = 6;
          for (let i = 0; i < sides; i++) {
            const ang = (i / sides) * Math.PI * 2 + dep.seed;
            const rad = r * (i % 2 === 0 ? 1.0 : 0.78);
            const px = Math.cos(ang) * rad;
            const py = Math.sin(ang) * rad;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.fillStyle = '#bae6fd';
          ctx.fill();
          ctx.strokeStyle = '#e0f2fe';
          ctx.lineWidth = 1.5;
          ctx.stroke();

          // Inner facet
          ctx.beginPath();
          ctx.arc(-r * 0.18, -r * 0.18, r * 0.36, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
          ctx.fill();
        } else {
          // Geometric mineral / iron-titanium outcrop
          ctx.beginPath();
          const sides = 5;
          for (let i = 0; i < sides; i++) {
            const ang = (i / sides) * Math.PI * 2 + dep.seed;
            const rad = r * (i % 2 === 0 ? 1.05 : 0.72);
            const px = Math.cos(ang) * rad;
            const py = Math.sin(ang) * rad;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.fillStyle = '#78350f';
          ctx.fill();
          ctx.strokeStyle = '#d97706';
          ctx.lineWidth = 1.6;
          ctx.stroke();

          // Metallic glint
          ctx.beginPath();
          ctx.moveTo(-r * 0.3, -r * 0.1);
          ctx.lineTo(r * 0.25, -r * 0.35);
          ctx.lineTo(r * 0.1, r * 0.2);
          ctx.closePath();
          ctx.fillStyle = 'rgba(251, 191, 36, 0.45)';
          ctx.fill();
        }

        // Subtle remaining ring
        ctx.beginPath();
        ctx.arc(0, 0, r + 5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (dep.amount / dep.maxAmount));
        ctx.strokeStyle = dep.type === 'ice' ? 'rgba(186, 230, 253, 0.45)' : 'rgba(245, 158, 11, 0.45)';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        ctx.restore();
      }
    }

    _drawExternalCables(ctx, state, sim) {
      ctx.save();
      ctx.setLineDash([4, 5]);
      ctx.lineWidth = 1.4;
      for (const ext of state.externals) {
        const nearest = sim.findNearestDome(ext.x, ext.y, null, true);
        if (!nearest.dome || nearest.dist > 440) continue;
        ctx.beginPath();
        ctx.moveTo(ext.x, ext.y);
        ctx.lineTo(nearest.dome.x, nearest.dome.y);
        ctx.strokeStyle =
          ext.connected && ext.output > 0.2
            ? 'rgba(250, 204, 21, 0.42)'
            : 'rgba(148, 163, 184, 0.25)';
        ctx.stroke();
      }
      ctx.restore();
    }

    _drawTunnels(ctx, state, sim, uiState) {
      const { RESOURCES } = MC.Config;

      for (const t of state.tunnels) {
        const a = sim.getDome(t.fromId);
        const b = sim.getDome(t.toId);
        if (!a || !b) continue;

        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const angle = Math.atan2(dy, dx);
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;

        ctx.save();

        // Ground shadow
        ctx.beginPath();
        ctx.moveTo(a.x, a.y + 4);
        ctx.lineTo(b.x, b.y + 4);
        ctx.strokeStyle = 'rgba(30, 10, 6, 0.35)';
        ctx.lineWidth = 14;
        ctx.stroke();

        // Glass corridor outer casing
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.strokeStyle = t.valveOpen
          ? 'rgba(226, 232, 240, 0.72)'
          : 'rgba(148, 163, 184, 0.45)';
        ctx.lineWidth = 11;
        ctx.stroke();

        // Glass inner tube
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.strokeStyle = t.active
          ? 'rgba(15, 23, 42, 0.58)'
          : 'rgba(30, 41, 59, 0.75)';
        ctx.lineWidth = 7;
        ctx.stroke();

        // Flowing colored resource particles inside the glass tunnel
        if (t.active && t.flowTypes.length > 0) {
          for (const p of t.particles) {
            const px = a.x + dx * p.t;
            const py = a.y + dy * p.t;
            const rType = t.flowTypes[p.typeIdx % t.flowTypes.length];
            const color = (RESOURCES[rType] && RESOURCES[rType].color) || '#67e8f9';

            ctx.beginPath();
            ctx.arc(px, py, 2.5, 0, Math.PI * 2);
            ctx.fillStyle = color;
            ctx.shadowColor = color;
            ctx.shadowBlur = 6;
            ctx.fill();
          }
          ctx.shadowBlur = 0;
        }

        // Airlock Valve at midpoint (clickable!)
        const isHovered = uiState.hoverValveId === t.id;
        ctx.save();
        ctx.translate(mx, my);
        ctx.rotate(angle);

        ctx.beginPath();
        ctx.arc(0, 0, isHovered ? 10 : 8, 0, Math.PI * 2);
        ctx.fillStyle = t.valveOpen ? '#0f172a' : '#7f1d1d';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = t.valveOpen ? '#67e8f9' : '#f87171';
        ctx.stroke();

        // Valve bar (parallel = open, perpendicular = closed)
        ctx.beginPath();
        if (t.valveOpen) {
          ctx.moveTo(-4, 0);
          ctx.lineTo(4, 0);
        } else {
          ctx.moveTo(0, -4.5);
          ctx.lineTo(0, 4.5);
        }
        ctx.strokeStyle = t.valveOpen ? '#67e8f9' : '#fca5a5';
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.restore();
        ctx.restore();
      }
    }

    _drawExternals(ctx, state) {
      for (const ext of state.externals) {
        ctx.save();
        ctx.translate(ext.x, ext.y);

        // Shadow
        ctx.beginPath();
        ctx.arc(2, 4, ext.radius, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(30, 10, 6, 0.32)';
        ctx.fill();

        if (ext.type === 'solar') {
          const w = 36;
          const h = 24;
          // Panel frame
          ctx.fillStyle = '#e2e8f0';
          ctx.fillRect(-w / 2 - 2, -h / 2 - 2, w + 4, h + 4);

          // Photovoltaic cells
          ctx.fillStyle = state.env.sunlight > 0.05 ? '#1e3a8a' : '#0f172a';
          ctx.fillRect(-w / 2, -h / 2, w, h);

          // Grid lines
          ctx.strokeStyle = 'rgba(147, 197, 253, 0.45)';
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          ctx.moveTo(-w / 2, 0);
          ctx.lineTo(w / 2, 0);
          ctx.moveTo(-w / 6, -h / 2);
          ctx.lineTo(-w / 6, h / 2);
          ctx.moveTo(w / 6, -h / 2);
          ctx.lineTo(w / 6, h / 2);
          ctx.stroke();

          // Mars Dust overlay proportional to ext.dust
          if (ext.dust > 1) {
            ctx.fillStyle = `rgba(168, 84, 50, ${(ext.dust / 100) * 0.88})`;
            ctx.fillRect(-w / 2, -h / 2, w, h);
          }

          // Small dust warning dot if dusty
          if (ext.dust >= 25) {
            ctx.beginPath();
            ctx.arc(w / 2 + 2, -h / 2 - 2, 4, 0, Math.PI * 2);
            ctx.fillStyle = '#f59e0b';
            ctx.fill();
          }
        } else if (ext.type === 'wind') {
          // Base pad
          ctx.beginPath();
          ctx.arc(0, 0, 12, 0, Math.PI * 2);
          ctx.fillStyle = '#e2e8f0';
          ctx.fill();
          ctx.strokeStyle = '#94a3b8';
          ctx.lineWidth = 1.5;
          ctx.stroke();

          // Rotating 3-blade rotor
          ctx.rotate(ext.spinAngle);
          for (let i = 0; i < 3; i++) {
            ctx.rotate((Math.PI * 2) / 3);
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(20, -2.2);
            ctx.lineTo(22, 0);
            ctx.lineTo(20, 2.2);
            ctx.closePath();
            ctx.fillStyle = '#f8fafc';
            ctx.fill();
          }

          // Hub cap
          ctx.beginPath();
          ctx.arc(0, 0, 3.5, 0, Math.PI * 2);
          ctx.fillStyle = '#38bdf8';
          ctx.fill();
        }

        ctx.restore();
      }
    }

    _drawDomes(ctx, state, uiState) {
      const { BUILDINGS } = MC.Config;

      for (const d of state.domes) {
        const bp = BUILDINGS[d.type];
        const isSelected = uiState.selectedDomeId === d.id;

        ctx.save();
        ctx.translate(d.x, d.y);

        // Integrated Space Shuttle docked to Hub
        if (d.type === 'hub') {
          this._drawShuttle(ctx, d.radius);
        }

        // Ground shadow
        ctx.beginPath();
        ctx.arc(4, 6, d.radius + 2, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(28, 9, 5, 0.38)';
        ctx.fill();

        // Selection ring
        if (isSelected) {
          ctx.beginPath();
          ctx.arc(0, 0, d.radius + 9, 0, Math.PI * 2);
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2;
          ctx.setLineDash([5, 4]);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // Outer structural base ring
        ctx.beginPath();
        ctx.arc(0, 0, d.radius, 0, Math.PI * 2);
        ctx.fillStyle = d.powered ? '#f1f5f9' : '#94a3b8';
        ctx.fill();

        // Subtle spherical dome shading
        const domeGrad = ctx.createRadialGradient(
          -d.radius * 0.28,
          -d.radius * 0.28,
          d.radius * 0.1,
          0,
          0,
          d.radius
        );
        if (d.frozen) {
          domeGrad.addColorStop(0, '#e0f2fe');
          domeGrad.addColorStop(1, '#7dd3fc');
        } else if (d.powered) {
          domeGrad.addColorStop(0, '#ffffff');
          domeGrad.addColorStop(0.75, '#e2e8f0');
          domeGrad.addColorStop(1, '#cbd5e1');
        } else {
          domeGrad.addColorStop(0, '#cbd5e1');
          domeGrad.addColorStop(1, '#64748b');
        }
        ctx.fillStyle = domeGrad;
        ctx.beginPath();
        ctx.arc(0, 0, d.radius - 3, 0, Math.PI * 2);
        ctx.fill();

        // Minimalist geodesic dome cross-ribs
        ctx.strokeStyle = 'rgba(100, 116, 139, 0.22)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(0, 0, d.radius * 0.62, 0, Math.PI * 2);
        ctx.stroke();

        // Accent status ring
        ctx.beginPath();
        ctx.arc(0, 0, d.radius, 0, Math.PI * 2);
        ctx.strokeStyle = d.leaking
          ? '#ef4444'
          : d.frozen
          ? '#38bdf8'
          : d.connected && d.enabled
          ? bp.accent
          : '#64748b';
        ctx.lineWidth = d.leaking ? 3.5 : 2.5;
        ctx.stroke();

        // Incubator circular progress ring
        if (d.type === 'incubator' && d.incubationProgress > 0) {
          ctx.beginPath();
          ctx.arc(
            0,
            0,
            d.radius + 5,
            -Math.PI / 2,
            -Math.PI / 2 + Math.PI * 2 * d.incubationProgress
          );
          ctx.strokeStyle = '#c084fc';
          ctx.lineWidth = 3.5;
          ctx.stroke();
        }

        // Vector minimalist dome icon
        this._drawDomeIcon(ctx, d.type, bp.accent, d.powered);

        // Specialist pips along bottom edge
        if (d.specialists > 0) {
          for (let i = 0; i < d.specialists; i++) {
            const offset = (i - (d.specialists - 1) / 2) * 11;
            ctx.beginPath();
            ctx.arc(offset, d.radius - 8, 3.6, 0, Math.PI * 2);
            ctx.fillStyle = '#0f172a';
            ctx.fill();
            ctx.strokeStyle = bp.accent;
            ctx.lineWidth = 1.5;
            ctx.stroke();
          }
        }

        // Leak pulsing ring & gas puff indicator
        if (d.leaking) {
          const pulseR = d.radius + 4 + Math.sin(state.time * 8) * 5;
          ctx.beginPath();
          ctx.arc(0, 0, pulseR, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(239, 68, 68, 0.75)';
          ctx.lineWidth = 2;
          ctx.stroke();
        }

        ctx.restore();
      }
    }

    _drawShuttle(ctx, hubRadius) {
      ctx.save();
      ctx.translate(0, -hubRadius - 22);

      // Landing shadow
      ctx.fillStyle = 'rgba(28, 9, 5, 0.35)';
      ctx.beginPath();
      ctx.ellipse(3, 5, 16, 28, 0, 0, Math.PI * 2);
      ctx.fill();

      // Connector airlock neck
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(-6, 12, 12, 16);

      // Delta wings
      ctx.beginPath();
      ctx.moveTo(0, -24);
      ctx.lineTo(22, 14);
      ctx.lineTo(0, 8);
      ctx.lineTo(-22, 14);
      ctx.closePath();
      ctx.fillStyle = '#e2e8f0';
      ctx.fill();
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Fuselage
      ctx.beginPath();
      ctx.ellipse(0, -2, 8.5, 22, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#f8fafc';
      ctx.fill();

      // Cockpit window
      ctx.beginPath();
      ctx.arc(0, -11, 4.2, Math.PI, 0);
      ctx.fillStyle = '#0f172a';
      ctx.fill();

      ctx.restore();
    }

    _drawDomeIcon(ctx, type, accent, powered) {
      ctx.save();
      const color = powered ? '#1e293b' : '#475569';
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (type === 'hub') {
        // Minimalist beacon / crosshairs
        ctx.beginPath();
        ctx.arc(0, 0, 9, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-14, 0);
        ctx.lineTo(-6, 0);
        ctx.moveTo(6, 0);
        ctx.lineTo(14, 0);
        ctx.moveTo(0, -14);
        ctx.lineTo(0, -6);
        ctx.moveTo(0, 6);
        ctx.lineTo(0, 14);
        ctx.stroke();
      } else if (type === 'power') {
        // Lightning bolt
        ctx.fillStyle = powered ? '#ca8a04' : '#475569';
        ctx.beginPath();
        ctx.moveTo(2, -13);
        ctx.lineTo(-8, 1);
        ctx.lineTo(0, 1);
        ctx.lineTo(-2, 13);
        ctx.lineTo(8, -1);
        ctx.lineTo(0, -1);
        ctx.closePath();
        ctx.fill();
      } else if (type === 'water') {
        // Water droplet
        ctx.fillStyle = powered ? '#0284c7' : '#475569';
        ctx.beginPath();
        ctx.moveTo(0, -12);
        ctx.bezierCurveTo(9, -1, 9, 10, 0, 11);
        ctx.bezierCurveTo(-9, 10, -9, -1, 0, -12);
        ctx.fill();
      } else if (type === 'farm') {
        // Geometric leaf
        ctx.fillStyle = powered ? '#16a34a' : '#475569';
        ctx.beginPath();
        ctx.moveTo(0, 11);
        ctx.quadraticCurveTo(-12, 2, 0, -12);
        ctx.quadraticCurveTo(12, 2, 0, 11);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(0, 9);
        ctx.lineTo(0, -6);
        ctx.stroke();
      } else if (type === 'fab') {
        // Minimalist hexagon + inner ring
        ctx.strokeStyle = powered ? '#ea580c' : '#475569';
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2 - Math.PI / 6;
          const x = Math.cos(a) * 11;
          const y = Math.sin(a) * 11;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, 4, 0, Math.PI * 2);
        ctx.fillStyle = powered ? '#ea580c' : '#475569';
        ctx.fill();
      } else if (type === 'incubator') {
        // Minimalist embryo / life double-circle
        ctx.strokeStyle = powered ? '#9333ea' : '#475569';
        ctx.beginPath();
        ctx.arc(0, 0, 10, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = powered ? '#a855f7' : '#475569';
        ctx.fill();
      }

      ctx.restore();
    }

    _drawRobots(ctx, state) {
      for (const bot of state.robots) {
        ctx.save();
        ctx.translate(bot.x, bot.y);

        // Work laser beam (mining / cleaning / repairing)
        if (bot.state === 'mining' || bot.state === 'cleaning' || bot.state === 'repairing') {
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(Math.cos(bot.angle) * 20, Math.sin(bot.angle) * 20);
          ctx.strokeStyle =
            bot.state === 'mining'
              ? '#38bdf8'
              : bot.state === 'cleaning'
              ? '#fde047'
              : '#4ade80';
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.restore();
        }

        ctx.rotate(bot.angle);

        // Night headlight cone
        if (state.env.sunlight < 0.3) {
          const coneGrad = ctx.createLinearGradient(6, 0, 42, 0);
          coneGrad.addColorStop(0, 'rgba(254, 240, 138, 0.35)');
          coneGrad.addColorStop(1, 'rgba(254, 240, 138, 0)');
          ctx.fillStyle = coneGrad;
          ctx.beginPath();
          ctx.moveTo(7, -3);
          ctx.lineTo(42, -14);
          ctx.lineTo(42, 14);
          ctx.lineTo(7, 3);
          ctx.closePath();
          ctx.fill();
        }

        // Shadow
        ctx.fillStyle = 'rgba(25, 8, 5, 0.35)';
        ctx.fillRect(-8, -6, 17, 15);

        // 4 wheels
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(-7, -7.5, 5, 2.5);
        ctx.fillRect(2, -7.5, 5, 2.5);
        ctx.fillRect(-7, 5, 5, 2.5);
        ctx.fillRect(2, 5, 5, 2.5);

        // Chassis
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(-8, -5.5, 16, 11);
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 1;
        ctx.strokeRect(-8, -5.5, 16, 11);

        // Front sensor visor
        ctx.fillStyle = '#0ea5e9';
        ctx.fillRect(5, -3.5, 2.5, 7);

        // Cargo indicator bar on back
        if (bot.cargoAmount > 0.2) {
          ctx.fillStyle = bot.cargoType === 'ice' ? '#38bdf8' : '#f59e0b';
          ctx.fillRect(-6, -3.5, 7, 7);
        }

        ctx.restore();
      }
    }

    _drawInteractionPreview(ctx, state, sim, uiState) {
      if (!uiState.mouseWorld) return;
      const { x, y } = uiState.mouseWorld;

      if (uiState.tool === 'build' && uiState.buildType) {
        const bp = MC.Config.BUILDINGS[uiState.buildType];
        const check = sim.canPlaceBuilding(uiState.buildType, x, y);

        ctx.save();
        // Auto-tunnel preview line if dome
        if (check.autoTunnel) {
          const from = check.autoTunnel.from;
          const len = check.autoTunnel.length;
          const optimal = len <= MC.Config.WORLD.OPTIMAL_TUNNEL_LENGTH;
          ctx.beginPath();
          ctx.moveTo(from.x, from.y);
          ctx.lineTo(x, y);
          ctx.strokeStyle = !check.ok
            ? 'rgba(239, 68, 68, 0.7)'
            : optimal
            ? 'rgba(74, 222, 128, 0.85)'
            : 'rgba(250, 204, 21, 0.85)';
          ctx.lineWidth = 6;
          ctx.setLineDash([8, 6]);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // Ghost building circle
        ctx.beginPath();
        ctx.arc(x, y, bp.radius, 0, Math.PI * 2);
        ctx.fillStyle = check.ok ? 'rgba(255, 255, 255, 0.28)' : 'rgba(239, 68, 68, 0.28)';
        ctx.fill();
        ctx.strokeStyle = check.ok ? '#4ade80' : '#ef4444';
        ctx.lineWidth = 2;
        ctx.stroke();

        // Compact floating cost / reason pill
        const label = check.ok
          ? `${check.cost} Metal`
          : check.reason;
        ctx.font = '600 12px Inter, system-ui, sans-serif';
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
        ctx.beginPath();
        ctx.roundRect(x - tw / 2 - 10, y - bp.radius - 30, tw + 20, 22, 6);
        ctx.fill();
        ctx.fillStyle = check.ok ? '#e2e8f0' : '#fca5a5';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, x, y - bp.radius - 19);

        ctx.restore();
      } else if (uiState.tool === 'tunnel' && uiState.tunnelFromId) {
        const from = sim.getDome(uiState.tunnelFromId);
        if (from) {
          const dist = Math.hypot(x - from.x, y - from.y);
          const inRange = dist <= MC.Config.WORLD.MAX_TUNNEL_LENGTH;
          const optimal = dist <= MC.Config.WORLD.OPTIMAL_TUNNEL_LENGTH;
          const cost = sim.getTunnelCost(dist);
          const canAfford = state.resources.metal >= cost;
          const ok = inRange && canAfford;

          ctx.save();
          ctx.beginPath();
          ctx.moveTo(from.x, from.y);
          ctx.lineTo(x, y);
          ctx.strokeStyle = !ok
            ? 'rgba(239, 68, 68, 0.75)'
            : optimal
            ? 'rgba(103, 232, 249, 0.9)'
            : 'rgba(250, 204, 21, 0.85)';
          ctx.lineWidth = 6;
          ctx.setLineDash([8, 6]);
          ctx.stroke();
          ctx.setLineDash([]);

          // Tunnel cost & length pill at midpoint
          const mx = (from.x + x) / 2;
          const my = (from.y + y) / 2 - 18;
          const label = !inRange
            ? 'Tünel çok uzun'
            : !canAfford
            ? `Yetersiz Metal (${cost})`
            : `${cost} Metal · ${Math.round(dist)}m`;
          ctx.font = '600 12px Inter, system-ui, sans-serif';
          const tw = ctx.measureText(label).width;
          ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
          ctx.beginPath();
          ctx.roundRect(mx - tw / 2 - 10, my - 11, tw + 20, 22, 6);
          ctx.fill();
          ctx.fillStyle = ok ? '#e2e8f0' : '#fca5a5';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, mx, my);
          ctx.restore();
        }
      } else if (uiState.tool === 'demolish' && uiState.demolishTarget) {
        const tgt = uiState.demolishTarget;
        ctx.save();
        if (tgt.kind === 'dome' || tgt.kind === 'external') {
          const ent = tgt.entity;
          const bp = MC.Config.BUILDINGS[ent.type];
          const isHub = tgt.kind === 'dome' && ent.type === 'hub';
          const r = (ent.radius || bp.radius || 20) + 6;
          ctx.beginPath();
          ctx.arc(ent.x, ent.y, r, 0, Math.PI * 2);
          ctx.fillStyle = isHub ? 'rgba(148, 163, 184, 0.16)' : 'rgba(239, 68, 68, 0.22)';
          ctx.fill();
          ctx.strokeStyle = isHub ? '#94a3b8' : '#f87171';
          ctx.lineWidth = 2.5;
          ctx.setLineDash([5, 4]);
          ctx.stroke();
          ctx.setLineDash([]);

          const refund = isHub
            ? 0
            : tgt.kind === 'dome'
            ? sim.getDomeDemolishRefund(ent.id)
            : sim.getDemolishRefund(ent.type);
          const label = isHub ? 'Merkez Üs yıkılamaz' : `${bp.name} · Yık (+${refund} Metal)`;
          ctx.font = '600 12px Inter, system-ui, sans-serif';
          const tw = ctx.measureText(label).width;
          ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
          ctx.beginPath();
          ctx.roundRect(ent.x - tw / 2 - 10, ent.y - r - 28, tw + 20, 22, 6);
          ctx.fill();
          ctx.fillStyle = isHub ? '#cbd5e1' : '#fca5a5';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, ent.x, ent.y - r - 17);
        } else if (tgt.kind === 'tunnel') {
          const t = tgt.entity;
          const a = sim.getDome(t.fromId);
          const b = sim.getDome(t.toId);
          if (a && b) {
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.strokeStyle = 'rgba(248, 113, 113, 0.9)';
            ctx.lineWidth = 8;
            ctx.setLineDash([7, 5]);
            ctx.stroke();
            ctx.setLineDash([]);

            const mx = (a.x + b.x) / 2;
            const my = (a.y + b.y) / 2 - 18;
            const refund = sim.getTunnelDemolishRefund(t.length);
            const label = `Tünel · Kaldır (+${refund} Metal)`;
            ctx.font = '600 12px Inter, system-ui, sans-serif';
            const tw = ctx.measureText(label).width;
            ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
            ctx.beginPath();
            ctx.roundRect(mx - tw / 2 - 10, my - 11, tw + 20, 22, 6);
            ctx.fill();
            ctx.fillStyle = '#fca5a5';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, mx, my);
          }
        }
        ctx.restore();
      }
    }

    _drawWorldAlerts(ctx, state) {
      ctx.save();
      ctx.font = '600 12px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      for (const a of state.alerts) {
        const alpha = Math.min(1, a.ttl / 1.2);
        const rise = (4.5 - a.ttl) * 8;
        const y = a.y - 54 - rise;
        const tw = ctx.measureText(a.text).width;

        ctx.globalAlpha = alpha;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
        ctx.beginPath();
        ctx.roundRect(a.x - tw / 2 - 10, y - 11, tw + 20, 22, 6);
        ctx.fill();

        ctx.fillStyle =
          a.type === 'danger'
            ? '#f87171'
            : a.type === 'warn'
            ? '#fbbf24'
            : a.type === 'good'
            ? '#4ade80'
            : '#e2e8f0';
        ctx.fillText(a.text, a.x, y + 4);
      }
      ctx.restore();
    }

    _drawAtmosphere(ctx, state, frameDt) {
      const env = state.env;

      // 1. Night darkness overlay (smooth twilight -> deep Martian night)
      const nightAlpha = Math.max(0, (1 - env.sunlight) * 0.56);
      if (nightAlpha > 0.01) {
        ctx.fillStyle = `rgba(10, 14, 28, ${nightAlpha})`;
        ctx.fillRect(0, 0, this.width, this.height);
      }

      // 2. Dust Storm sweeping wind particles & ochre haze
      if (env.stormIntensity > 0.02) {
        ctx.save();
        ctx.fillStyle = `rgba(154, 68, 36, ${env.stormIntensity * 0.28})`;
        ctx.fillRect(0, 0, this.width, this.height);

        ctx.strokeStyle = `rgba(245, 190, 148, ${env.stormIntensity * 0.35})`;
        ctx.lineWidth = 1.6;
        for (const p of this._stormParticles) {
          p.x += p.speed * frameDt * (0.8 + env.stormIntensity);
          p.y += p.speed * 0.22 * frameDt;
          if (p.x > 1.1) p.x = -0.1;
          if (p.y > 1.1) p.y = -0.1;
          const sx = p.x * this.width;
          const sy = p.y * this.height;
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(sx + p.len, sy + p.len * 0.22);
          ctx.stroke();
        }
        ctx.restore();
      }
    }
  }

  MC.Renderer = Renderer;
})(window);
