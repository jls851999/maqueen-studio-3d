/**
 * Track & Obstacle Surface Manager (2048x2048 px = 2.0m x 2.0m physical floor)
 * Resolution: ~0.976 mm/pixel — ideal for 15-20 mm line tracking tape & 3.5 mm IR spots.
 */
(function (global) {
  'use strict';

  const CANVAS_SIZE = 2048;
  const ARENA_SIZE_M = 2.0; // -1.0m to +1.0m on X and Z

  class TrackSurface {
    constructor() {
      this.size = CANVAS_SIZE;
      this.arenaSize = ARENA_SIZE_M;
      this.pxPerMeter = CANVAS_SIZE / ARENA_SIZE_M;

      this.canvas = document.createElement('canvas');
      this.canvas.width = CANVAS_SIZE;
      this.canvas.height = CANVAS_SIZE;
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });

      this.imageData = null;
      this.dirty = true;
      this.obstacles = [];
      this.spawnPose = { x: 0, z: 0.48, theta: Math.PI / 2 };
      this.currentTrackId = null;
      this.floorModified = false;
      this.savedTracks = {};
      this.onChangeCallback = null;

      this.loadPresetTrack('official', 18, { skipSaveCurrent: true });
    }

    saveCurrentTrackSnapshot() {
      if (!this.currentTrackId) return;
      const hasObs = Array.isArray(this.obstacles) && this.obstacles.length > 0;
      if (!this.floorModified && !hasObs) {
        delete this.savedTracks[this.currentTrackId];
        return;
      }
      this.savedTracks[this.currentTrackId] = {
        obstacles: JSON.parse(JSON.stringify(this.obstacles || [])),
        hasCustomFloor: !!this.floorModified,
        imageDataUrl: this.floorModified ? this.canvas.toDataURL('image/png') : null
      };
    }

    worldToPx(wx, wz) {
      const u = (wx + this.arenaSize * 0.5) / this.arenaSize;
      const v = (wz + this.arenaSize * 0.5) / this.arenaSize;
      return {
        px: Math.max(0, Math.min(this.size - 1, u * this.size)),
        py: Math.max(0, Math.min(this.size - 1, v * this.size))
      };
    }

    pxToWorld(px, py) {
      return {
        wx: (px / this.size - 0.5) * this.arenaSize,
        wz: (py / this.size - 0.5) * this.arenaSize
      };
    }

    refreshImageData() {
      this.imageData = this.ctx.getImageData(0, 0, this.size, this.size).data;
      this.dirty = true;
      if (this.onChangeCallback) this.onChangeCallback();
    }

    /**
     * Sample normalized luminance [0..1] at world coordinates (meters).
     * 0 = pitch black line, 1 = bright white mat.
     */
    sampleLuminance(wx, wz) {
      if (!this.imageData) this.refreshImageData();
      const u = (wx + this.arenaSize * 0.5) / this.arenaSize;
      const v = (wz + this.arenaSize * 0.5) / this.arenaSize;
      if (u < 0 || u >= 1 || v < 0 || v >= 1) return 1.0;
      const px = Math.floor(u * this.size);
      const py = Math.floor(v * this.size);
      const idx = (py * this.size + px) * 4;
      const r = this.imageData[idx];
      const g = this.imageData[idx + 1];
      const b = this.imageData[idx + 2];
      return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    }

    clearFloor() {
      const ctx = this.ctx;
      // Matte off-white studio mat (like DFRobot printed track paper)
      ctx.fillStyle = '#f3f5f8';
      ctx.fillRect(0, 0, this.size, this.size);

      // Subtle 10cm measurement grid (light enough so IR sensors read 1 = white!)
      ctx.strokeStyle = '#e1e6ee';
      ctx.lineWidth = 1.5;
      const stepPx = 0.1 * this.pxPerMeter;
      ctx.beginPath();
      for (let i = 0; i <= 20; i++) {
        const p = i * stepPx;
        ctx.moveTo(p, 0); ctx.lineTo(p, this.size);
        ctx.moveTo(0, p); ctx.lineTo(this.size, p);
      }
      ctx.stroke();

      // Perimeter safety frame (very subtle grey)
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 8;
      ctx.strokeRect(20, 20, this.size - 40, this.size - 40);
    }

    strokeWorldPath(points, lineWidthMm = 18, closed = false, color = '#111318') {
      if (!points || points.length < 2) return;
      const ctx = this.ctx;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = (lineWidthMm / 1000) * this.pxPerMeter;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      const p0 = this.worldToPx(points[0][0], points[0][1]);
      ctx.moveTo(p0.px, p0.py);
      for (let i = 1; i < points.length; i++) {
        const p = this.worldToPx(points[i][0], points[i][1]);
        ctx.lineTo(p.px, p.py);
      }
      if (closed) ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }

    drawWorldBrushSegment(x1, z1, x2, z2, widthMm = 18, erase = false) {
      const ctx = this.ctx;
      const p1 = this.worldToPx(x1, z1);
      const p2 = this.worldToPx(x2, z2);
      ctx.save();
      ctx.strokeStyle = erase ? '#f3f5f8' : '#111318';
      ctx.lineWidth = (widthMm / 1000) * this.pxPerMeter;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(p1.px, p1.py);
      ctx.lineTo(p2.px, p2.py);
      ctx.stroke();
      ctx.restore();
      this.floorModified = true;
      this.refreshImageData();
    }

    drawWorldBezier(p0, p1, p2, widthMm = 18) {
      const ctx = this.ctx;
      const a = this.worldToPx(p0.x, p0.z);
      const b = this.worldToPx(p1.x, p1.z);
      const c = this.worldToPx(p2.x, p2.z);
      ctx.save();
      ctx.strokeStyle = '#111318';
      ctx.lineWidth = (widthMm / 1000) * this.pxPerMeter;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(a.px, a.py);
      ctx.quadraticCurveTo(b.px, b.py, c.px, c.py);
      ctx.stroke();
      ctx.restore();
      this.floorModified = true;
      this.refreshImageData();
    }

    loadPresetTrack(trackId, lineWidthMm = 18, options = {}) {
      if (this.currentTrackId && !options.skipSaveCurrent) {
        this.saveCurrentTrackSnapshot();
      }
      this.currentTrackId = trackId;
      this.floorModified = false;
      this.clearFloor();
      this.obstacles = [];

      const ctx = this.ctx;
      const lw = (lineWidthMm / 1000) * this.pxPerMeter;

      if (trackId === 'official') {
        // Piste Officielle Maqueen : grand circuit fluide avec S-curve et virages progressifs
        const pts = [];
        const samples = 240;
        for (let i = 0; i < samples; i++) {
          const t = (i / samples) * Math.PI * 2;
          // Kidney / Maqueen official mat shape: straight bottom, S-dip on top
          const x = 0.62 * Math.cos(t);
          const z = 0.44 * Math.sin(t) - 0.14 * Math.sin(2 * t) * Math.exp(-Math.pow(Math.cos(t), 2) * 1.2);
          pts.push([x, z]);
        }
        this.strokeWorldPath(pts, lineWidthMm, true);
        // Spawn right on bottom straight heading +X (theta = PI/2)
        // At t = PI/2: x = 0, z = 0.44, dx/dt = -0.62 -> tangent points -X (-PI/2)
        // Let's place robot at t = PI/2 facing -X (theta = -PI/2) or +X (theta = +PI/2)!
        // Wait: at t = PI/2, x=0, z=0.44, slope dz/dx = 0 -> horizontal straight!
        this.spawnPose = { x: 0.0, z: 0.44, theta: Math.PI / 2 };

      } else if (trackId === 'figure8') {
        // Circuit en 8 (Lemniscate)
        const pts = [];
        const samples = 260;
        for (let i = 0; i < samples; i++) {
          const t = (i / samples) * Math.PI * 2;
          const x = 0.66 * Math.sin(t);
          const z = 0.38 * Math.sin(2 * t);
          pts.push([x, z]);
        }
        this.strokeWorldPath(pts, lineWidthMm, true);
        // At t = 0: x=0, z=0, dx/dt=0.66, dz/dt=0.76 -> heading atan2(dx, dz)
        this.spawnPose = { x: 0.0, z: 0.0, theta: Math.atan2(0.66, 0.76) };

      } else if (trackId === 'slalom') {
        // Slalom serré (test d'inertie et dérapage à haute vitesse)
        const pts = [];
        // Top straight
        for (let i = 0; i <= 60; i++) {
          const u = i / 60;
          const x = -0.58 + u * 1.16;
          const z = -0.45 + 0.17 * Math.sin(u * Math.PI * 4);
          pts.push([x, z]);
        }
        // Right U-turn
        for (let i = 1; i <= 30; i++) {
          const a = -Math.PI / 2 + (i / 30) * Math.PI;
          pts.push([0.58 + 0.22 * Math.cos(a), -0.23 + 0.22 * Math.sin(a)]);
        }
        // Return bottom straight with gentle wave
        for (let i = 0; i <= 60; i++) {
          const u = i / 60;
          const x = 0.58 - u * 1.16;
          const z = 0.35 + 0.12 * Math.sin(u * Math.PI * 3);
          pts.push([x, z]);
        }
        // Left U-turn back to start
        for (let i = 1; i < 30; i++) {
          const a = Math.PI / 2 + (i / 30) * Math.PI;
          pts.push([-0.58 + 0.22 * Math.cos(a), -0.05 + 0.40 * Math.sin(a)]);
        }
        // Smooth closed loop cleanly with rounded rectangle + slalom
        this.clearFloor();
        ctx.save();
        ctx.strokeStyle = '#111318';
        ctx.lineWidth = lw;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        const slalomPts = [];
        // Bottom straight (spawn here)
        for (let i = 0; i <= 40; i++) slalomPts.push([-0.55 + (i / 40) * 1.10, 0.48]);
        // Right arc up
        for (let i = 1; i <= 24; i++) {
          const a = Math.PI / 2 - (i / 24) * Math.PI;
          slalomPts.push([0.55 + 0.26 * Math.cos(a), 0.22 + 0.26 * Math.sin(a)]);
        }
        // Slalom zig-zag right to left
        for (let i = 1; i <= 100; i++) {
          const u = i / 100;
          const x = 0.55 - u * 1.10;
          const z = -0.04 - 0.18 * Math.sin(u * Math.PI * 3);
          slalomPts.push([x, z]);
        }
        // Left arc down to bottom straight
        for (let i = 1; i < 24; i++) {
          const a = -Math.PI / 2 - (i / 24) * Math.PI;
          slalomPts.push([-0.55 + 0.26 * Math.cos(a), 0.22 + 0.26 * Math.sin(a)]);
        }
        this.strokeWorldPath(slalomPts, lineWidthMm, true);
        ctx.restore();
        this.spawnPose = { x: -0.25, z: 0.48, theta: Math.PI / 2 };

      } else if (trackId === 'corners90') {
        // Virages à 90° + chicanes
        const pts = [
          [-0.60, 0.48],
          [0.60, 0.48],
          [0.60, -0.05],
          [0.18, -0.05],
          [0.18, -0.48],
          [-0.60, -0.48],
          [-0.60, 0.48]
        ];
        this.strokeWorldPath(pts, lineWidthMm, true);
        this.spawnPose = { x: -0.20, z: 0.48, theta: Math.PI / 2 };

      } else if (trackId === 'gaps') {
        // Ligne avec coupures & intersections
        const pts = [];
        for (let i = 0; i < 200; i++) {
          const t = (i / 200) * Math.PI * 2;
          pts.push([0.58 * Math.cos(t), 0.44 * Math.sin(t)]);
        }
        this.strokeWorldPath(pts, lineWidthMm, true);
        // Cross intersection through center
        this.strokeWorldPath([[-0.58, 0], [0.58, 0]], lineWidthMm, false);
        this.strokeWorldPath([[0, -0.44], [0, 0.44]], lineWidthMm, false);
        // Two 3.5 cm gaps on top/left to test gap memory
        this.drawWorldBrushSegment(-0.18, -0.42, -0.14, -0.43, 28, true);
        this.drawWorldBrushSegment(0.28, 0.38, 0.32, 0.36, 28, true);
        this.spawnPose = { x: 0.0, z: 0.44, theta: Math.PI / 2 };

      } else if (trackId === 'obstacles') {
        // Arène d'évitement d'obstacles 3D (HC-SR04) + ligne guide périphérique
        const ring = [];
        for (let i = 0; i < 160; i++) {
          const t = (i / 160) * Math.PI * 2;
          ring.push([0.78 * Math.cos(t), 0.78 * Math.sin(t)]);
        }
        this.strokeWorldPath(ring, 14, true, '#334155');
        this.obstacles = [
          { id: 'obs_1', type: 'box', x: 0.0, z: -0.28, w: 0.14, d: 0.09, h: 0.11, rot: 0.15, color: '#ea580c' },
          { id: 'obs_2', type: 'box', x: 0.36, z: 0.05, w: 0.11, d: 0.16, h: 0.12, rot: -0.2, color: '#0284c7' },
          { id: 'obs_3', type: 'cylinder', x: -0.32, z: -0.08, radius: 0.065, h: 0.12, color: '#eab308' },
          { id: 'obs_4', type: 'box', x: 0.08, z: 0.36, w: 0.22, d: 0.07, h: 0.10, rot: 0.05, color: '#dc2626' },
          { id: 'obs_5', type: 'cone', x: -0.28, z: 0.30, radius: 0.055, h: 0.13, color: '#f97316' },
          { id: 'obs_6', type: 'box', x: 0.40, z: -0.40, w: 0.12, d: 0.12, h: 0.11, rot: 0.4, color: '#14b8a6' }
        ];
        this.spawnPose = { x: 0.0, z: 0.08, theta: Math.PI }; // Facing -Z straight towards obs_1 (28+8=36cm away!)
      }

      // Add subtle start marker chevrons beside the track (white-safe light blue)
      this.drawStartMarker(this.spawnPose.x, this.spawnPose.z, this.spawnPose.theta);

      // Restore any saved drawings & 3D obstacles the user previously made on this track!
      const saved = (!options.forceReset && this.savedTracks) ? this.savedTracks[trackId] : null;
      if (saved) {
        if (Array.isArray(saved.obstacles)) {
          this.obstacles = JSON.parse(JSON.stringify(saved.obstacles));
        }
        if (saved.hasCustomFloor && saved.imageDataUrl) {
          this.floorModified = true;
          this.refreshImageData();
          this.applyRemoteFloor(saved.imageDataUrl).then(() => {
            if (options.onRestored) options.onRestored();
          });
          return;
        }
      }
      this.refreshImageData();
      if (options.onRestored) options.onRestored();
    }

    drawStartMarker(x, z, theta) {
      const ctx = this.ctx;
      const p = this.worldToPx(x, z);
      ctx.save();
      ctx.translate(p.px, p.py);
      ctx.rotate(-theta + Math.PI / 2);
      // Very bright cyan-tinted ring outside sensor path so IR still sees white (>0.75 lum)
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, 0, 52, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    importImage(img) {
      const ctx = this.ctx;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, this.size, this.size);
      // Cover / contain centered
      const scale = Math.min(this.size / img.width, this.size / img.height);
      const w = img.width * scale;
      const h = img.height * scale;
      ctx.drawImage(img, (this.size - w) * 0.5, (this.size - h) * 0.5, w, h);
      this.floorModified = true;
      this.refreshImageData();
    }

    addObstacle(type, x, z) {
      const id = 'obs_' + Math.random().toString(36).slice(2, 8);
      let obs;
      if (type === 'wall') {
        obs = { id, type: 'box', x, y: 0, z, w: 0.28, d: 0.05, h: 0.11, rot: 0, color: '#334155' };
      } else if (type === 'cone') {
        obs = { id, type: 'cone', x, y: 0, z, radius: 0.048, h: 0.12, color: '#52525b' };
      } else if (type === 'cylinder') {
        obs = { id, type: 'cylinder', x, y: 0, z, radius: 0.055, h: 0.11, color: '#4b5563' };
      } else if (type === 'ramp') {
        obs = { id, type: 'ramp', x, y: 0, z, w: 0.24, d: 0.34, h: 0.050, rot: 0, color: '#3f4a5a' };
      } else if (type === 'prism') {
        obs = { id, type: 'prism', x, y: 0, z, w: 0.24, d: 0.38, h: 0.042, rot: 0, color: '#374151' };
      } else if (type === 'bridge') {
        obs = { id, type: 'bridge', x, y: 0, z, w: 0.24, d: 0.68, h: 0.055, rot: 0, color: '#3b4754' };
      } else if (type === 'platform') {
        obs = { id, type: 'platform', x, y: 0.050, z, w: 0.32, d: 0.32, h: 0.014, rot: 0, color: '#475569' };
      } else {
        obs = { id, type: 'box', x, y: 0, z, w: 0.10, d: 0.10, h: 0.10, rot: 0, color: '#475569' };
      }
      this.obstacles.push(obs);
      if (this.onChangeCallback) this.onChangeCallback('obstacles');
      return obs;
    }

    removeObstacle(id) {
      this.obstacles = this.obstacles.filter(o => o.id !== id);
      if (this._obsCanvases) this._obsCanvases.delete(id);
      if (this.onChangeCallback) this.onChangeCallback('obstacles');
    }

    /**
     * Each drivable 3D structure (bridge, ramp, prism, platform) gets its OWN independent 256x256
     * drawing canvas so drawings on the floor stay on the floor, and drawings on a bridge stay on that bridge!
     */
    getObstacleCanvas(obs) {
      if (!this._obsCanvases) this._obsCanvases = new Map();
      let entry = this._obsCanvases.get(obs.id);
      if (!entry) {
        const size = 256;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        // Matte dark-ish road grey (luminance ~0.52 -> IR reads 1 = background; black line reads 0!)
        ctx.fillStyle = '#7e8896';
        ctx.fillRect(0, 0, size, size);
        // Subtle grip texture lines
        ctx.strokeStyle = 'rgba(255,255,255,0.06)';
        ctx.lineWidth = 2;
        for (let y = 12; y < size; y += 16) {
          ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(size, y); ctx.stroke();
        }
        entry = {
          canvas,
          ctx,
          size,
          imageData: ctx.getImageData(0, 0, size, size).data,
          loadedDataUrl: null,
          dirty: true
        };
        this._obsCanvases.set(obs.id, entry);
      }
      if (obs.drawingDataUrl && obs.drawingDataUrl !== entry.loadedDataUrl) {
        entry.loadedDataUrl = obs.drawingDataUrl;
        const img = new Image();
        img.onload = () => {
          entry.ctx.drawImage(img, 0, 0, entry.size, entry.size);
          entry.imageData = entry.ctx.getImageData(0, 0, entry.size, entry.size).data;
          entry.dirty = true;
        };
        img.src = obs.drawingDataUrl;
      }
      return entry;
    }

    _worldToObstaclePx(obs, wx, wz, size) {
      const rot = obs.rot || 0;
      const cosR = Math.cos(rot);
      const sinR = Math.sin(rot);
      const relX = wx - obs.x;
      const relZ = wz - obs.z;
      const lx = relX * cosR - relZ * sinR;
      const lz = relX * sinR + relZ * cosR;
      const w = obs.w || 0.24;
      const d = obs.d || (obs.type === 'bridge' ? 0.68 : 0.34);
      const u = (lx + w * 0.5) / w;
      const v = (lz + d * 0.5) / d;
      return { u, v, px: u * size, py: v * size };
    }

    drawOnObstacleSegment(obs, x1, z1, x2, z2, widthMm = 18, erase = false) {
      const entry = this.getObstacleCanvas(obs);
      const p1 = this._worldToObstaclePx(obs, x1, z1, entry.size);
      const p2 = this._worldToObstaclePx(obs, x2, z2, entry.size);
      const avgDim = ((obs.w || 0.24) + (obs.d || 0.40)) * 0.5;
      const pxPerM = entry.size / Math.max(0.1, avgDim);
      const ctx = entry.ctx;
      ctx.save();
      ctx.strokeStyle = erase ? '#7e8896' : '#0b0d12';
      ctx.lineWidth = Math.max(4, (widthMm / 1000) * pxPerM);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(p1.px, p1.py);
      ctx.lineTo(p2.px, p2.py);
      ctx.stroke();
      ctx.restore();
      entry.imageData = ctx.getImageData(0, 0, entry.size, entry.size).data;
      entry.dirty = true;
    }

    finalizeObstacleDrawing(obs) {
      const entry = this.getObstacleCanvas(obs);
      obs.drawingDataUrl = entry.canvas.toDataURL('image/png');
      entry.loadedDataUrl = obs.drawingDataUrl;
    }

    sampleObstacleLuminance(obs, wx, wz) {
      const entry = this.getObstacleCanvas(obs);
      const p = this._worldToObstaclePx(obs, wx, wz, entry.size);
      if (p.u < 0 || p.u >= 1 || p.v < 0 || p.v >= 1) return null;
      const px = Math.floor(p.u * entry.size);
      const py = Math.floor(p.v * entry.size);
      const idx = (py * entry.size + px) * 4;
      const r = entry.imageData[idx];
      const g = entry.imageData[idx + 1];
      const b = entry.imageData[idx + 2];
      return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    }

    exportFloorForLan() {
      const tmp = document.createElement('canvas');
      tmp.width = 512;
      tmp.height = 512;
      const tctx = tmp.getContext('2d');
      tctx.drawImage(this.canvas, 0, 0, 512, 512);
      return tmp.toDataURL('image/png');
    }

    applyRemoteFloor(dataUrl) {
      return new Promise((resolve) => {
        if (!dataUrl) return resolve();
        const img = new Image();
        img.onload = () => {
          this.ctx.drawImage(img, 0, 0, this.size, this.size);
          this.imageData = this.ctx.getImageData(0, 0, this.size, this.size).data;
          this.dirty = true;
          resolve();
        };
        img.onerror = () => resolve();
        img.src = dataUrl;
      });
    }

    exportJSON() {
      return JSON.stringify({
        version: 1,
        arenaSize: this.arenaSize,
        spawnPose: this.spawnPose,
        obstacles: this.obstacles,
        imageDataUrl: this.canvas.toDataURL('image/png')
      });
    }

    importJSON(jsonStr) {
      return new Promise((resolve, reject) => {
        try {
          const data = JSON.parse(jsonStr);
          if (data.spawnPose) this.spawnPose = data.spawnPose;
          this.obstacles = Array.isArray(data.obstacles) ? data.obstacles : [];
          if (data.imageDataUrl) {
            const img = new Image();
            img.onload = () => {
              this.importImage(img);
              resolve(data);
            };
            img.onerror = reject;
            img.src = data.imageDataUrl;
          } else {
            this.refreshImageData();
            resolve(data);
          }
        } catch (err) {
          reject(err);
        }
      });
    }
  }

  global.TrackSurface = TrackSurface;
})(window);
