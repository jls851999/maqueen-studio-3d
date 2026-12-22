/**
 * Maqueen Studio 3D — Main Application Controller
 * Integrates Multi-micro:bit MakeCode IDEs, Local Async Runtime, 240Hz Physics,
 * Three.js 3D Scene, Track Editor, Interactive Gamepad, and Live Telemetry.
 */
(function (global) {
  'use strict';

  const ACCENT_PALETTE = [0x10b981, 0x06b6d4, 0xf59e0b, 0x3b82f6, 0xec4899];

  /**
   * Persistent browser storage (IndexedDB with localStorage fallback)
   * Stores full projects including 2048x2048 custom track images without hitting 5MB localStorage limits.
   */
  const StudioStorage = {
    DB_NAME: 'MaqueenStudio3D',
    STORE_NAME: 'projects',
    KEY: 'autosave_v1',

    _open() {
      return new Promise((resolve, reject) => {
        if (!global.indexedDB) return reject(new Error('IndexedDB unavailable'));
        const req = global.indexedDB.open(this.DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(this.STORE_NAME)) {
            db.createObjectStore(this.STORE_NAME);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    },

    async save(data) {
      try {
        const db = await this._open();
        await new Promise((resolve, reject) => {
          const tx = db.transaction(this.STORE_NAME, 'readwrite');
          tx.objectStore(this.STORE_NAME).put(data, this.KEY);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        db.close();
        return true;
      } catch (_) {
        try {
          // Fallback: save lightweight version without large track image if quota exceeded
          const lite = Object.assign({}, data);
          if (lite.track) lite.track = Object.assign({}, lite.track, { imageDataUrl: null });
          localStorage.setItem(this.KEY, JSON.stringify(lite));
          return true;
        } catch (__) {
          return false;
        }
      }
    },

    async load() {
      try {
        const db = await this._open();
        const val = await new Promise((resolve, reject) => {
          const tx = db.transaction(this.STORE_NAME, 'readonly');
          const req = tx.objectStore(this.STORE_NAME).get(this.KEY);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => reject(req.error);
        });
        db.close();
        if (val) return val;
      } catch (_) {}
      try {
        const raw = localStorage.getItem(this.KEY);
        return raw ? JSON.parse(raw) : null;
      } catch (_) {
        return null;
      }
    },

    async clear() {
      try {
        const db = await this._open();
        await new Promise((resolve, reject) => {
          const tx = db.transaction(this.STORE_NAME, 'readwrite');
          tx.objectStore(this.STORE_NAME).delete(this.KEY);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        db.close();
      } catch (_) {}
      try { localStorage.removeItem(this.KEY); } catch (_) {}
    }
  };

  class MaqueenStudioApp {
    constructor() {
      this.radioBus = new global.VirtualRadioBus();
      this.trackSurface = new global.TrackSurface();
      this.boards = []; // Array of { id, name, role, accentColor, physics, runtime, codeTs, codePy, lang, files }
      this.activeBoardId = null;
      this.ideView = 'makecode'; // 'makecode' | 'code'
      this.simRunning = false;
      this.simPaused = false;
      this.radioPacketCount = 0;
      this._autosaveTimer = null;
      this._restoring = false;
      this._applyingRemoteScene = false;
      this._sceneUpdatedAt = 0;

      // FPS tracker
      this._fpsFrames = 0;
      this._fpsLast = performance.now();
      this._currentFps = 60;
      this._lastFrameTime = performance.now();

      this._initComponents();
      this._bindUI();
      this._initDefaultBoards();
      this._boot();

      // Start main 60fps loop
      requestAnimationFrame((t) => this._loop(t));
    }

    async _boot() {
      const saved = await StudioStorage.load();
      if (saved && saved.type === 'maqueen-studio-project' && Array.isArray(saved.boards) && saved.boards.length) {
        try {
          await this.restoreProject(saved, true);
          this.toast('Projet restauré automatiquement (sauvegarde locale)', 'info');
          return;
        } catch (err) {
          console.warn('Autosave restore failed:', err);
        }
      }
      this.loadPreset('line_follower', false);
    }

    _getLocalSceneSnapshot() {
      return {
        trackId: this.trackSurface.currentTrackId || 'official',
        obstacles: this.trackSurface.obstacles || [],
        customFloorDataUrl: this.trackSurface.floorModified ? this.trackSurface.exportFloorForLan() : null,
        sceneTs: this._sceneUpdatedAt || 0
      };
    }

    _applyRemoteScene(msg) {
      if (!msg) return;
      this._applyingRemoteScene = true;
      try {
        const trackId = msg.trackId || 'official';
        const trackChanged = this.trackSurface.currentTrackId !== trackId;
        const sel = document.getElementById('quick-track-select');
        if (sel && Array.from(sel.options).some(o => o.value === trackId)) {
          sel.value = trackId;
        }
        // Save our previous local track drawings before switching, then load remote track preset cleanly
        if (trackChanged) {
          this.trackSurface.loadPresetTrack(trackId, this.scene3D.lineWidthMm, { forceReset: true });
        } else if (!msg.floorDataUrl && this.trackSurface.floorModified) {
          this.trackSurface.loadPresetTrack(trackId, this.scene3D.lineWidthMm, { forceReset: true, skipSaveCurrent: true });
        }
        this.trackSurface.obstacles = Array.isArray(msg.obstacles) ? msg.obstacles : [];
        if (this.scene3D) this.scene3D.syncObstacles();
        this._refreshSelectedObstacleInspector();
        this._sceneUpdatedAt = Math.max(this._sceneUpdatedAt || 0, msg.sceneTs || Date.now());

        if (msg.floorDataUrl) {
          this.trackSurface.floorModified = true;
          this.trackSurface.applyRemoteFloor(msg.floorDataUrl).finally(() => {
            this._applyingRemoteScene = false;
          });
        } else {
          this.trackSurface.floorModified = false;
          this._applyingRemoteScene = false;
        }
        if (trackChanged) {
          this.resetRobotsPosition();
          this.toast(`Carte LAN synchronisée : ${trackId}`, 'info');
        }
      } catch (err) {
        this._applyingRemoteScene = false;
        console.warn('Remote scene apply error:', err);
      }
    }

    _initComponents() {
      // 1. Gamepad Console UI (supports multiple independent gamepads)
      this.activeGamepadId = null;
      this.gamepadUI = new global.GamepadConsoleUI(
        document.getElementById('gamepad-mount'),
        (ev) => this._onGamepadEvent(ev),
        {
          onAddGamepad: () => this.addNewGamepadQuick(),
          onSelectGamepad: (id) => {
            this.activeGamepadId = id;
            this.selectBoard(id);
          }
        }
      );

      // 2. Three.js 3D Scene
      this.scene3D = new global.SimulatorScene3D(
        document.getElementById('scene-container'),
        this.trackSurface,
        {
          onMicrobitButton: (robotId, button, pressed) => this._on3DButton(robotId, button, pressed),
          onDragRobot: (robotId, wx, wz, shiftKey) => this._onDragRobot(robotId, wx, wz, shiftKey),
          onRotateRobot: (robotId, deltaAngle) => this._onRotateRobot(robotId, deltaAngle),
          onSelectObstacle: (obs) => this._updateTinkercadInspector(obs),
          onObstacleLiveEdit: () => this._broadcastObstaclesLan(false)
        }
      );

      // 3. MakeCode Bridge
      this.mcBridge = new global.MakeCodeBridge({
        onReady: (boardId) => {
          const b = this.getBoard(boardId);
          if (b) b.mcReady = true;
          this._updateMcStatusBanner();
          this.toast(`MakeCode prêt pour ${b ? b.name : boardId}`, 'info');
        },
        onProjectUpdated: (boardId, files) => {
          const b = this.getBoard(boardId);
          if (!b) return;
          if (b.directDirty) {
            // Do not overwrite newer Code Direct edits with a stale MakeCode iframe snapshot!
            return;
          }
          b.files = files;
          b.lastSyncedAt = new Date().toLocaleTimeString('fr-FR', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
          let changed = false;
          if (typeof files['main.ts'] === 'string' && files['main.ts'].trim() && files['main.ts'] !== b.codeTs) {
            b.codeTs = files['main.ts'];
            changed = true;
          }
          if (typeof files['main.py'] === 'string' && files['main.py'].trim() && files['main.py'] !== b.codePy) {
            b.codePy = files['main.py'];
            changed = true;
          }
          // Determine preferred edited language from pxt.json if available
          if (files['pxt.json']) {
            try {
              const cfg = JSON.parse(files['pxt.json']);
              const nextLang = (cfg.preferredEditor === 'pyprj' && b.codePy) ? 'py' : 'ts';
              if (nextLang !== b.lang) {
                b.lang = nextLang;
                changed = true;
              }
            } catch (_) {}
          }
          if (boardId === this.activeBoardId) {
            this._updateMcStatusBanner();
            if (changed) this._refreshDirectEditor();
          }
          if (changed && this.simRunning && !this.simPaused) {
            this._restartBoardRuntime(b);
          }
          if (changed) {
            this.scheduleAutosave();
          }
        },
        onHexDownloaded: (boardId, hexContent, filename) => {
          const safe = (filename || 'microbit-program').replace(/[^a-zA-Z0-9_-]/g, '_');
          this._triggerDownload(hexContent, `${safe}.hex`, 'application/octet-stream');
          this.toast(`Fichier Universal .hex compilé par MakeCode : ${safe}.hex`, 'info');
        }
      });

      // 4. Radio Packet Monitor Callback
      this.radioBus.onPacketCallback = (entry) => this._appendRadioPacket(entry);

      // 5. Track surface change listener (syncs 3D meshes, autosave, and LAN scene!)
      this.trackSurface.onChangeCallback = (kind) => {
        if (this.scene3D) this.scene3D.syncObstacles();
        this.scheduleAutosave();
        if (!this._applyingRemoteScene && !this._restoring && (kind === 'obstacles' || kind === 'floor')) {
          this._sceneUpdatedAt = Date.now();
          if (kind === 'floor') this.trackSurface.floorModified = true;
          if (this.multiplayer && this.multiplayer.inArena) {
            if (kind === 'obstacles') {
              this.multiplayer.broadcastObstacles(this.trackSurface.obstacles, true);
            } else if (kind === 'floor') {
              this.multiplayer.broadcastFloor(this.trackSurface.exportFloorForLan());
            }
          }
        }
      };

      // 6. Automatic Local Network (LAN) Shadow-Micro:bit Arena
      if (global.MultiplayerArena) {
        this.multiplayer = new global.MultiplayerArena({
          radioBus: this.radioBus,
          getLocalShadowSnapshot: () => ({
            boards: this.boards.filter(b => !!b.physics),
            running: this.simRunning
          }),
          getLocalSceneSnapshot: () => this._getLocalSceneSnapshot(),
          onRemoteRadio: (msg) => {
            this.radioBus.injectExternalPacket(msg.fromName, msg.group, msg.power, msg.packet, msg.peerId);
          },
          onRemoteRobotRemoved: (remoteKey) => {
            if (this.scene3D) this.scene3D.removeRobot(remoteKey);
          },
          onRemoteScene: (msg) => this._applyRemoteScene(msg),
          onRemoteTrackChange: (trackId) => {
            this._applyRemoteScene({ trackId, obstacles: [], floorDataUrl: null });
          },
          onRemoteObstacles: (obstacles) => {
            this._applyingRemoteScene = true;
            try {
              this.trackSurface.obstacles = Array.isArray(obstacles) ? obstacles : [];
              if (this.scene3D) this.scene3D.syncObstacles();
              this._refreshSelectedObstacleInspector();
              this._sceneUpdatedAt = Date.now();
            } finally {
              this._applyingRemoteScene = false;
            }
          },
          onRemoteFloor: (imageDataUrl) => {
            this._applyingRemoteScene = true;
            this.trackSurface.floorModified = true;
            this._sceneUpdatedAt = Date.now();
            this.trackSurface.applyRemoteFloor(imageDataUrl).finally(() => {
              this._applyingRemoteScene = false;
            });
          },
          onStatusChange: (st) => this._updateMultiplayerUI(st)
        });
        this.radioBus.onExternalBroadcast = (sender, packet) => {
          this.multiplayer.broadcastRadioPacket(sender, packet);
        };
      }
    }

    _initDefaultBoards() {
      // Micro:bit #1: DFRobot Maqueen Lite V4.2
      this.addBoard({
        id: 'mb_maqueen_1',
        name: 'Maqueen #1',
        role: 'robot',
        codeTs: '',
        codePy: ''
      });

      // Micro:bit #2: DFRobot Gamepad V4.0
      this.addBoard({
        id: 'mb_gamepad_2',
        name: 'Gamepad #2',
        role: 'gamepad',
        codeTs: '',
        codePy: ''
      });

      this.selectBoard('mb_maqueen_1');
    }

    getBoard(id) {
      return this.boards.find(b => b.id === id) || null;
    }

    getPrimaryRobotBoard() {
      const active = this.getBoard(this.activeBoardId);
      if (active && active.physics) return active;
      return this.boards.find(b => b.role === 'robot') || null;
    }

    getGamepadBoards() {
      return this.boards.filter(b => b.role === 'gamepad');
    }

    getGamepadBoard() {
      const gps = this.getGamepadBoards();
      if (!gps.length) return null;
      return gps.find(b => b.id === this.activeGamepadId) || gps[0];
    }

    _syncGamepadUI() {
      const gps = this.getGamepadBoards();
      if (!gps.length) {
        this.activeGamepadId = null;
      } else if (!gps.some(b => b.id === this.activeGamepadId)) {
        this.activeGamepadId = gps[0].id;
      }
      this.gamepadUI.setGamepadBoards(gps, this.activeGamepadId);
    }

    addNewGamepadQuick() {
      const gpCount = this.getGamepadBoards().length + 1;
      const groupNum = gpCount;
      const name = `Gamepad #${gpCount + 1}`;
      const codeTs = `// ${name} — Groupe Radio ${groupNum}\nradio.setGroup(${groupNum})\nbasic.showNumber(${groupNum})\n\nbasic.forever(function () {\n    let y = Math.round(Math.map(pins.analogReadPin(AnalogReadWritePin.P2), 0, 1023, -255, 255))\n    let x = Math.round(Math.map(pins.analogReadPin(AnalogReadWritePin.P1), 0, 1023, -150, 150))\n    if (Math.abs(y) < 35) y = 0\n    if (Math.abs(x) < 35) x = 0\n    radio.sendValue("Y", y)\n    radio.sendValue("X", x)\n    basic.pause(35)\n})\n`;
      const nb = this.addBoard({ name, role: 'gamepad', codeTs, codePy: '' });
      this.activeGamepadId = nb.id;
      this._syncGamepadUI();
      this.selectBoard(nb.id);
      this.scheduleAutosave();
      this.toast(`Télécommande ajoutée : ${nb.name} (Groupe ${groupNum})`, 'success');
    }

    addBoard({ id, name, role, codeTs, codePy }) {
      const idx = this.boards.length;
      const boardId = id || ('mb_' + Date.now().toString(36) + '_' + idx);
      const accentColor = ACCENT_PALETTE[idx % ACCENT_PALETTE.length];

      let physics = null;
      if (role === 'robot') {
        const robotCount = this.boards.filter(b => b.role === 'robot').length;
        physics = new global.MaqueenPhysics();
        const sp = this.trackSurface.spawnPose;
        const offset = robotCount * 0.14;
        physics.reset(sp.x, sp.z - offset, sp.theta);
      }

      const gamepadState = role === 'gamepad' ? global.GamepadConsoleUI.createEmptyState() : null;

      const runtime = new global.MicrobitRuntime(
        {
          id: boardId,
          name,
          role,
          physics,
          gamepadState
        },
        this.radioBus,
        (srcId, srcName, msg) => this._appendSerialLog(srcName, msg)
      );

      const board = {
        id: boardId,
        name,
        role,
        accentColor,
        physics,
        gamepadState,
        runtime,
        codeTs: codeTs || `// ${name}\nbasic.showIcon(IconNames.Heart)\n`,
        codePy: codePy || `# ${name}\nbasic.show_icon(IconNames.Heart)\n`,
        lang: 'ts',
        mcReady: false,
        files: null
      };

      this.boards.push(board);
      this.mcBridge.mountBoard(
        boardId,
        document.getElementById('makecode-host'),
        name,
        role,
        board.codeTs,
        board.codePy
      );

      if (physics) {
        this.scene3D.ensureRobot(boardId, accentColor);
      }
      if (role === 'gamepad') {
        if (!this.activeGamepadId) this.activeGamepadId = boardId;
        this._syncGamepadUI();
      }

      this._renderBoardTabs();
      return board;
    }

    removeBoard(boardId) {
      if (this.boards.length <= 1) return;
      const idx = this.boards.findIndex(b => b.id === boardId);
      if (idx < 0) return;
      const board = this.boards[idx];
      board.runtime.stop();
      this.radioBus.unregister(board.runtime);
      this.mcBridge.unmountBoard(boardId);
      if (board.physics) this.scene3D.removeRobot(boardId);
      this.boards.splice(idx, 1);

      if (this.activeBoardId === boardId) {
        this.selectBoard(this.boards[0].id);
      }
      this._syncGamepadUI();
      this._renderBoardTabs();
      this.scheduleAutosave();
    }

    selectBoard(boardId) {
      const b = this.getBoard(boardId);
      if (!b) return;
      if (this.activeBoardId && this.activeBoardId !== boardId) {
        if (this.ideView === 'code') {
          this._commitDirectEditorText();
        } else {
          const prev = this.getBoard(this.activeBoardId);
          if (prev && prev.mcReady && !prev.directDirty) {
            this.mcBridge.requestSave(prev.id);
          }
        }
      }
      this.activeBoardId = boardId;
      this.mcBridge.showOnlyBoard(boardId);
      if (b.role === 'gamepad') {
        this.activeGamepadId = b.id;
        this._syncGamepadUI();
      }
      this._renderBoardTabs();
      this._refreshDirectEditor();
      this._updateMcStatusBanner();
    }

    _renderBoardTabs() {
      const container = document.getElementById('board-tabs');
      container.innerHTML = '';

      for (const b of this.boards) {
        const tab = document.createElement('button');
        tab.type = 'button';
        tab.className = 'board-tab' + (b.id === this.activeBoardId ? ' is-active' : '');
        const hexCol = '#' + b.accentColor.toString(16).padStart(6, '0');
        const roleIcon = b.role === 'robot' ? '🤖' : b.role === 'gamepad' ? '🎮' : '📡';
        tab.innerHTML = `<span class="board-dot" style="background:${hexCol}"></span><span>${roleIcon} ${b.name}</span>`;
        tab.addEventListener('click', () => this.selectBoard(b.id));

        if (b.id !== 'mb_maqueen_1' && b.id !== 'mb_gamepad_2') {
          const closeBtn = document.createElement('span');
          closeBtn.className = 'board-tab-close';
          closeBtn.textContent = '×';
          closeBtn.title = 'Supprimer ce micro:bit';
          closeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.removeBoard(b.id);
          });
          tab.appendChild(closeBtn);
        }
        container.appendChild(tab);
      }

      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'board-tab-add';
      addBtn.id = 'btn-add-board';
      addBtn.textContent = '+ Ajouter micro:bit';
      addBtn.addEventListener('click', () => this._openAddBoardModal());
      container.appendChild(addBtn);
    }

    _refreshDirectEditor() {
      const b = this.getBoard(this.activeBoardId);
      if (!b) return;
      const ta = document.getElementById('code-textarea');
      const lbl = document.getElementById('code-editor-label');
      const errBar = document.getElementById('code-error-bar');
      ta.value = b.lang === 'py' ? b.codePy : b.codeTs;
      lbl.textContent = `${b.lang === 'py' ? 'main.py' : 'main.ts'} — ${b.name}`;
      if (b.runtime.lastError) {
        errBar.textContent = b.runtime.lastError;
        errBar.classList.add('is-visible');
      } else {
        errBar.classList.remove('is-visible');
      }
      // Update lang switcher active state
      document.querySelectorAll('#mc-lang-switch button').forEach(btn => {
        btn.classList.toggle('is-active', btn.dataset.lang === b.lang);
      });
    }

    _updateMcStatusBanner() {
      const b = this.getBoard(this.activeBoardId);
      const banner = document.getElementById('mc-status-banner');
      const txt = document.getElementById('mc-status-text');
      if (!b) return;
      if (b.mcReady) {
        const syncSuffix = b.lastSyncedAt ? ` · Dernière sync ${b.lastSyncedAt}` : ' · Sync auto active';
        txt.textContent = `MakeCode connecté (${b.name})${syncSuffix}`;
        banner.querySelector('.sim-dot').style.background = '#10b981';
      } else {
        txt.textContent = `MakeCode en chargement (${b.name}) · Utilisez « Code Direct » ou patientez`;
        banner.querySelector('.sim-dot').style.background = '#f59e0b';
      }
    }

    loadPreset(presetId, autoRun = true) {
      const preset = global.SIM_PRESETS[presetId];
      if (!preset) return;
      this.stopSimulation();

      // Load recommended track
      if (preset.recommendedTrack) {
        this.trackSurface.loadPresetTrack(preset.recommendedTrack);
        document.getElementById('quick-track-select').value = preset.recommendedTrack;
      }

      const mqBoard = this.getBoard('mb_maqueen_1');
      const gpBoard = this.getBoard('mb_gamepad_2');

      if (mqBoard && preset.boards.maqueen) {
        mqBoard.name = preset.boards.maqueen.name;
        mqBoard.runtime.name = mqBoard.name;
        mqBoard.codeTs = preset.boards.maqueen.ts;
        mqBoard.codePy = preset.boards.maqueen.py;
        mqBoard.lang = 'ts';
        this.mcBridge.importCode(mqBoard.id, mqBoard.name, mqBoard.role, mqBoard.codeTs, mqBoard.codePy);
      }

      if (gpBoard && preset.boards.gamepad) {
        gpBoard.name = preset.boards.gamepad.name;
        gpBoard.runtime.name = gpBoard.name;
        gpBoard.codeTs = preset.boards.gamepad.ts;
        gpBoard.codePy = preset.boards.gamepad.py;
        gpBoard.lang = 'ts';
        this.mcBridge.importCode(gpBoard.id, gpBoard.name, gpBoard.role, gpBoard.codeTs, gpBoard.codePy);
      }

      this.resetRobotsPosition();
      this._renderBoardTabs();
      this._refreshDirectEditor();
      this._updateMcStatusBanner();
      document.getElementById('preset-select').value = presetId;

      if (presetId === 'radio_rc') {
        document.getElementById('pane-gamepad').classList.remove('is-hidden');
        document.getElementById('btn-toggle-gamepad').classList.add('btn-active');
      }

      this.scheduleAutosave();
      this.toast(`Preset chargé : ${preset.title}`, 'info');
      if (autoRun) this.startSimulation();
    }

    _restartBoardRuntime(board) {
      const src = board.lang === 'py' ? board.codePy : board.codeTs;
      const res = board.runtime.start(src, board.lang);
      if (!res.ok) {
        this.toast(`Erreur sur ${board.name} : ${res.error}`, 'error');
      }
      if (board.id === this.activeBoardId) this._refreshDirectEditor();
      return res;
    }

    async startSimulation() {
      // Save any edits in direct editor or flush latest code from MakeCode iframes (skipping boards edited in Code Direct)
      if (this.ideView === 'code') {
        this._commitDirectEditorText();
      }
      await Promise.all(
        this.boards.map(b => (b.mcReady && !b.directDirty) ? this.mcBridge.requestSaveAsync(b.id, 450) : Promise.resolve(false))
      );
      this.simRunning = true;
      this.simPaused = false;
      this.scene3D.clearTrail();

      const localPhysics = this.boards.filter(b => !!b.physics).map(b => b.physics);
      const remotePhysics = this.multiplayer ? this.multiplayer.getRemotePhysicsList() : [];
      const allRobots = localPhysics.concat(remotePhysics);

      for (const b of this.boards) {
        if (b.physics) {
          b.physics.updateSensors(this.trackSurface, this.trackSurface.obstacles, allRobots);
        }
        this._restartBoardRuntime(b);
      }
      if (this.multiplayer && this.multiplayer.inArena) {
        this.multiplayer.broadcastShadowSync(this.boards.filter(b => !!b.physics), true, 'start');
      }
      this._updateSimStatusUI();
    }

    pauseSimulation() {
      if (!this.simRunning) return;
      this.simPaused = !this.simPaused;
      for (const b of this.boards) b.runtime.setPaused(this.simPaused);
      this._updateSimStatusUI();
    }

    stepSimulation() {
      if (!this.simRunning) {
        this.startSimulation();
        this.pauseSimulation();
      } else if (!this.simPaused) {
        this.pauseSimulation();
      }
      const stepRobots = [];
      for (const b of this.boards) {
        b.runtime.stepOnce();
        if (b.physics) stepRobots.push(b.physics);
      }
      if (stepRobots.length) {
        global.MaqueenPhysics.stepWorld(stepRobots, 1 / 60, this.trackSurface, this.trackSurface.obstacles, stepRobots);
      }
    }

    stopSimulation() {
      this.simRunning = false;
      this.simPaused = false;
      for (const b of this.boards) {
        b.runtime.stop();
        if (b.physics) {
          b.physics.stopMotor(2);
          b.physics.vx = 0;
          b.physics.vz = 0;
          b.physics.omega = 0;
        }
      }
      if (this.multiplayer && this.multiplayer.inArena) {
        this.multiplayer.broadcastShadowSync(this.boards.filter(b => !!b.physics), false, 'stop');
      }
      this._updateSimStatusUI();
    }

    resetRobotsPosition() {
      const sp = this.trackSurface.spawnPose;
      const lanSlot = this.multiplayer && this.multiplayer.inArena ? this.multiplayer.getArenaSlotIndex() : 0;
      const lateralOffset = lanSlot === 0 ? 0 : (lanSlot % 2 === 1 ? 0.16 * Math.ceil(lanSlot / 2) : -0.16 * (lanSlot / 2));
      let robotIdx = 0;
      for (const b of this.boards) {
        if (!b.physics) continue;
        const offset = robotIdx * 0.14;
        const rx = sp.x + lateralOffset;
        const rz = sp.z - offset;
        const ry = global.MaqueenPhysics.getSurfaceTopAt
          ? global.MaqueenPhysics.getSurfaceTopAt(rx, rz, this.trackSurface.obstacles) + 0.002
          : 0;
        b.physics.reset(rx, rz, sp.theta, ry);
        b.physics.updateSensors(this.trackSurface, this.trackSurface.obstacles);
        robotIdx++;
      }
      this.scene3D.clearTrail();
      if (this.multiplayer && this.multiplayer.inArena) {
        this.multiplayer.broadcastShadowSync(this.boards.filter(b => !!b.physics), this.simRunning, 'reset');
      }
    }

    _updateSimStatusUI() {
      const pill = document.getElementById('sim-status-pill');
      const txt = document.getElementById('sim-status-text');
      const pauseBtn = document.getElementById('btn-pause');
      pill.classList.remove('is-running', 'is-paused');
      if (this.simRunning && !this.simPaused) {
        pill.classList.add('is-running');
        txt.textContent = 'En cours';
        pauseBtn.textContent = '⏸ Pause';
      } else if (this.simRunning && this.simPaused) {
        pill.classList.add('is-paused');
        txt.textContent = 'En pause';
        pauseBtn.textContent = '▶ Reprendre';
      } else {
        txt.textContent = 'Arrêté';
        pauseBtn.textContent = '⏸ Pause';
      }
    }

    _commitDirectEditorText() {
      const b = this.getBoard(this.activeBoardId);
      if (!b) return;
      const ta = document.getElementById('code-textarea');
      if (b.lang === 'py') {
        if (ta.value !== b.codePy) {
          b.codePy = ta.value;
          b.directDirty = true;
        }
      } else {
        if (ta.value !== b.codeTs) {
          b.codeTs = ta.value;
          b.directDirty = true;
        }
      }
    }

    _onGamepadEvent(ev) {
      const gpBoard = (ev.boardId && this.getBoard(ev.boardId)) || this.getGamepadBoard();
      if (!gpBoard) return;
      if (ev.type === 'button') {
        if (ev.code === 'A' || ev.code === 'B') {
          gpBoard.runtime.setButton(ev.code, ev.pressed);
        }
        gpBoard.runtime.notifyGamepadPinEvent(ev.pin, ev.pressed);
      }
    }

    enterLanArena() {
      if (!this.multiplayer || this.multiplayer.inArena) return;
      this.multiplayer.enterArena();
      const ws = document.getElementById('workspace');
      const bar = document.getElementById('lan-arena-bar');
      if (ws) ws.classList.add('is-lan-mode');
      if (bar) bar.style.display = 'flex';
      this.resetRobotsPosition();
      this.multiplayer.broadcastShadowSync(this.boards.filter(b => !!b.physics), this.simRunning, 'sync');
      setTimeout(() => this.scene3D && this.scene3D.resize(), 40);
      this.toast('Mode Réseau Local activé ! Micro:bit miroir synchronisé.', 'success');
    }

    leaveLanArena() {
      if (!this.multiplayer || !this.multiplayer.inArena) return;
      this.multiplayer.leaveArena();
      const ws = document.getElementById('workspace');
      const bar = document.getElementById('lan-arena-bar');
      if (ws) ws.classList.remove('is-lan-mode');
      if (bar) bar.style.display = 'none';
      setTimeout(() => this.scene3D && this.scene3D.resize(), 40);
      this.toast('Réseau local quitté — retour en mode solo.', 'info');
    }

    _updateMultiplayerUI(st) {
      const badge = document.getElementById('mp-peer-badge');
      const statusEl = document.getElementById('mp-status-text');
      const autoBtn = document.getElementById('btn-lan-auto');
      const joinBtn = document.getElementById('btn-mp-join');
      const leaveBtn = document.getElementById('btn-mp-leave');
      const playersEl = document.getElementById('lan-arena-players');
      const nameIn = document.getElementById('mp-player-name');

      if (nameIn && !nameIn.value && st.playerName) {
        nameIn.value = st.playerName;
      }

      if (badge) {
        badge.textContent = `(${st.inArena ? st.arenaPeerCount : st.discoveredCount})`;
      }

      // Dynamic topbar button: appears automatically when another PC/tab is detected on the same network!
      if (autoBtn) {
        const shouldShow = st.discoveredCount > 0 || st.inArena;
        autoBtn.style.display = shouldShow ? '' : 'none';
        autoBtn.classList.toggle('is-joined', !!st.inArena);
        if (st.inArena) {
          const total = st.arenaPeerCount + 1;
          autoBtn.textContent = `🌐 Arène LAN (${total}) · Quitter`;
        } else {
          const n = st.discoveredCount;
          autoBtn.textContent = `🌐 Réseau local (${n} PC) · Rejoindre`;
        }
      }

      if (joinBtn) joinBtn.style.display = st.inArena ? 'none' : '';
      if (leaveBtn) leaveBtn.style.display = st.inArena ? '' : 'none';

      // Render connected player chips inside the LAN Arena header bar
      if (playersEl && st.inArena) {
        const toHex = (c) => '#' + Number(c || 0x10b981).toString(16).padStart(6, '0');
        let html = `<span class="lan-player-chip"><span class="lan-player-dot" style="background:${toHex(st.playerColor)}"></span>${st.playerName} (Toi)</span>`;
        for (const p of (st.peers || [])) {
          if (!p.inArena) continue;
          html += `<span class="lan-player-chip"><span class="lan-player-dot" style="background:${toHex(p.color)}"></span>${p.name}</span>`;
        }
        playersEl.innerHTML = html;
      }

      if (statusEl) {
        const parts = [];
        if (st.customRoom) parts.push(`Salon privé : ${st.customRoom}`);
        else if (st.p2pCount > 0) parts.push('⚡ P2P Direct Wi-Fi (50 Hz)');
        else parts.push(st.brokerConnected ? 'Auto Wi-Fi LAN actif' : 'Mode onglets locaux');
        if (st.inArena) {
          parts.push(`Dans l'arène (${st.arenaPeerCount + 1} joueur(s), ${st.remoteRobotCount} robot(s) distant(s))`);
        } else if (st.discoveredCount > 0) {
          parts.push(`${st.discoveredCount} autre(s) PC détecté(s) sur le réseau !`);
        } else {
          parts.push('Aucun autre PC détecté pour le moment');
        }
        statusEl.textContent = parts.join(' · ');
      }
    }

    _on3DButton(robotId, button, pressed) {
      const b = this.getBoard(robotId);
      if (!b) return;
      if (button === 'RESET') {
        if (pressed) {
          this.toast(`Reset micro:bit (${b.name})`, 'info');
          if (this.simRunning) this._restartBoardRuntime(b);
        }
        return;
      }
      b.runtime.setButton(button, pressed);
    }

    _onDragRobot(robotId, wx, wz, shiftKey) {
      const b = this.getBoard(robotId);
      if (!b || !b.physics) return;
      if (shiftKey) {
        const ang = Math.atan2(wx - b.physics.x, wz - b.physics.z);
        b.physics.setPose(b.physics.x, Math.max(0, b.physics.y || 0), b.physics.z, ang);
      } else {
        const nx = Math.max(-0.92, Math.min(0.92, wx));
        const nz = Math.max(-0.92, Math.min(0.92, wz));
        const ny = global.MaqueenPhysics.getSurfaceTopAt
          ? global.MaqueenPhysics.getSurfaceTopAt(nx, nz, this.trackSurface.obstacles) + 0.003
          : 0.002;
        b.physics.setPose(nx, ny, nz, b.physics.theta);
      }
      b.physics.updateSensors(this.trackSurface, this.trackSurface.obstacles);
    }

    _onRotateRobot(robotId, deltaAngle) {
      const b = this.getBoard(robotId);
      if (!b || !b.physics) return;
      b.physics.setPose(b.physics.x, Math.max(0, b.physics.y || 0), b.physics.z, b.physics.theta + deltaAngle);
      b.physics.updateSensors(this.trackSurface, this.trackSurface.obstacles);
    }

    serializeProject() {
      const primary = this.getPrimaryRobotBoard();
      const physParams = primary && primary.physics ? {
        batteryVoltage: primary.physics.params.batteryVoltage,
        mass: primary.physics.params.mass,
        grip: primary.physics.params.grip,
        motorAsymmetry: primary.physics.params.motorAsymmetry,
        pwmDeadzone: primary.physics.params.pwmDeadzone,
        motorTau: primary.physics.params.motorTau
      } : null;

      return {
        type: 'maqueen-studio-project',
        version: 1,
        savedAt: new Date().toISOString(),
        activeBoardId: this.activeBoardId,
        ideView: this.ideView,
        boards: this.boards.map(b => ({
          id: b.id,
          name: b.name,
          role: b.role,
          accentColor: b.accentColor,
          codeTs: b.codeTs || '',
          codePy: b.codePy || '',
          lang: b.lang || 'ts'
        })),
        track: {
          currentTrackId: this.trackSurface.currentTrackId || 'official',
          floorModified: !!this.trackSurface.floorModified,
          savedTracks: this.trackSurface.savedTracks || {},
          spawnPose: this.trackSurface.spawnPose,
          obstacles: this.trackSurface.obstacles || [],
          imageDataUrl: this.trackSurface.canvas.toDataURL('image/png')
        },
        physics: physParams
      };
    }

    scheduleAutosave(immediate = false) {
      if (this._restoring) return;
      if (this._autosaveTimer) {
        clearTimeout(this._autosaveTimer);
        this._autosaveTimer = null;
      }
      const doSave = () => {
        if (this._restoring) return;
        const snapshot = this.serializeProject();
        StudioStorage.save(snapshot);
      };
      if (immediate) doSave();
      else this._autosaveTimer = setTimeout(doSave, 650);
    }

    async restoreProject(proj, fromAutosave = false) {
      if (!proj || !Array.isArray(proj.boards) || !proj.boards.length) {
        throw new Error('Fichier projet invalide (aucune carte micro:bit).');
      }
      this._restoring = true;
      try {
        this.stopSimulation();

        // 1. Restore track surface (per-track saved drawings + current track)
        if (proj.track) {
          this.trackSurface.savedTracks = (proj.track.savedTracks && typeof proj.track.savedTracks === 'object')
            ? proj.track.savedTracks
            : {};
          if (proj.track.imageDataUrl) {
            await this.trackSurface.importJSON(JSON.stringify({
              version: 1,
              arenaSize: 2,
              spawnPose: proj.track.spawnPose || { x: 0, z: 0.48, theta: Math.PI / 2 },
              obstacles: proj.track.obstacles || [],
              imageDataUrl: proj.track.imageDataUrl
            }));
            this.trackSurface.currentTrackId = proj.track.currentTrackId || 'official';
            this.trackSurface.floorModified = !!proj.track.floorModified;
          } else if (proj.track.currentTrackId && proj.track.currentTrackId !== 'custom') {
            this.trackSurface.loadPresetTrack(proj.track.currentTrackId, 18, { skipSaveCurrent: true });
          }
          if (proj.track.currentTrackId) {
            const sel = document.getElementById('quick-track-select');
            if (sel && Array.from(sel.options).some(o => o.value === proj.track.currentTrackId)) {
              sel.value = proj.track.currentTrackId;
            }
          }
        }

        // 2. Remove existing boards cleanly
        while (this.boards.length > 0) {
          const old = this.boards.pop();
          old.runtime.stop();
          this.radioBus.unregister(old.runtime);
          this.mcBridge.unmountBoard(old.id);
          if (old.physics) this.scene3D.removeRobot(old.id);
        }

        // 3. Recreate boards from saved project
        for (const bd of proj.boards) {
          const created = this.addBoard({
            id: bd.id,
            name: bd.name || 'micro:bit',
            role: bd.role || 'robot',
            codeTs: bd.codeTs || '',
            codePy: bd.codePy || ''
          });
          created.lang = bd.lang === 'py' ? 'py' : 'ts';
          if (typeof bd.accentColor === 'number') created.accentColor = bd.accentColor;
        }

        // 4. Restore physics calibration parameters & sync sliders
        if (proj.physics) {
          const setSlider = (id, val) => {
            const el = document.getElementById(id);
            if (el && typeof val === 'number' && !Number.isNaN(val)) {
              el.value = val;
              el.dispatchEvent(new Event('input'));
            }
          };
          setSlider('sl-voltage', proj.physics.batteryVoltage);
          setSlider('sl-mass', Math.round((proj.physics.mass || 0.128) * 1000));
          setSlider('sl-grip', proj.physics.grip);
          setSlider('sl-asym', Number(((proj.physics.motorAsymmetry || 0.028) * 100).toFixed(1)));
          setSlider('sl-deadzone', proj.physics.pwmDeadzone);
          setSlider('sl-tau', Math.round((proj.physics.motorTau || 0.075) * 1000));
        }

        // 5. Select active board & restore view
        const targetId = this.getBoard(proj.activeBoardId) ? proj.activeBoardId : this.boards[0].id;
        this.activeBoardId = targetId;
        this.mcBridge.showOnlyBoard(targetId);
        this.resetRobotsPosition();
        this._renderBoardTabs();
        this._refreshDirectEditor();
        this._updateMcStatusBanner();
      } finally {
        this._restoring = false;
      }
      if (!fromAutosave) {
        this.scheduleAutosave(true);
      }
    }

    async exportFullProject() {
      if (this.ideView === 'code') {
        this._commitDirectEditorText();
      } else {
        await Promise.all(
          this.boards.map(b => (b.mcReady && !b.directDirty) ? this.mcBridge.requestSaveAsync(b.id, 450) : Promise.resolve(false))
        );
      }
      const proj = this.serializeProject();
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
      const filename = `maqueen-projet-${stamp}.mqproj.json`;
      this._triggerDownload(JSON.stringify(proj, null, 2), filename, 'application/json');
      this.toast(`Projet complet exporté : ${filename}`, 'success');
    }

    async importFullProjectFile(file) {
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        if (parsed && parsed.type === 'maqueen-studio-project' && Array.isArray(parsed.boards)) {
          await this.restoreProject(parsed, false);
          this.toast(`Projet importé : ${file.name} (${parsed.boards.length} cartes)`, 'success');
        } else if (parsed && parsed.imageDataUrl) {
          // User selected a track JSON file -> load it gracefully as track!
          await this.trackSurface.importJSON(JSON.stringify(parsed));
          this.resetRobotsPosition();
          this.scheduleAutosave();
          this.toast(`Piste JSON chargée : ${file.name}`, 'info');
        } else {
          throw new Error('Format JSON non reconnu (attendu : .mqproj.json ou piste).');
        }
      } catch (err) {
        this.toast(`Erreur import projet : ${err.message}`, 'error');
      }
    }

    async newBlankProject() {
      const ok = global.confirm('Créer un nouveau projet vierge ?\nLes modifications actuelles non exportées seront effacées.');
      if (!ok) return;
      this.stopSimulation();
      await StudioStorage.clear();

      this._restoring = true;
      try {
        while (this.boards.length > 0) {
          const old = this.boards.pop();
          old.runtime.stop();
          this.radioBus.unregister(old.runtime);
          this.mcBridge.unmountBoard(old.id);
          if (old.physics) this.scene3D.removeRobot(old.id);
        }
        this.trackSurface.loadPresetTrack('official');
        document.getElementById('quick-track-select').value = 'official';
        this.addBoard({
          id: 'mb_maqueen_1',
          name: 'Maqueen #1',
          role: 'robot',
          codeTs: '// Nouveau projet Maqueen #1\nbasic.showIcon(IconNames.Heart)\n',
          codePy: '# Nouveau projet Maqueen #1\nbasic.show_icon(IconNames.Heart)\n'
        });
        this.addBoard({
          id: 'mb_gamepad_2',
          name: 'Gamepad #2',
          role: 'gamepad',
          codeTs: '// Nouveau projet Gamepad #2\nradio.setGroup(1)\nbasic.showIcon(IconNames.SmallDiamond)\n',
          codePy: '# Nouveau projet Gamepad #2\nradio.set_group(1)\nbasic.show_icon(IconNames.SmallDiamond)\n'
        });
        document.getElementById('btn-reset-phys').click();
        this.selectBoard('mb_maqueen_1');
        this.resetRobotsPosition();
      } finally {
        this._restoring = false;
      }
      this.scheduleAutosave(true);
      this.toast('Nouveau projet vierge créé !', 'info');
    }

    async importUploadedFile(file) {
      const b = this.getBoard(this.activeBoardId);
      if (!b || !file) return;
      const lower = file.name.toLowerCase();

      // Full project or track JSON dropped/imported
      if (lower.endsWith('.json') || lower.endsWith('.mqproj')) {
        await this.importFullProjectFile(file);
        return;
      }

      const text = await file.text();

      if (lower.endsWith('.hex')) {
        // Send to MakeCode iframe too if ready
        this.mcBridge.importHexFile(b.id, file.name, text);
        try {
          const extracted = await global.MicrobitHexCodec.extractProjectFromHex(text);
          b.files = extracted.files;
          if (extracted.files['main.ts']) {
            b.codeTs = extracted.files['main.ts'];
            b.lang = 'ts';
          }
          if (extracted.files['main.py']) {
            b.codePy = extracted.files['main.py'];
            if (!extracted.files['main.ts']) b.lang = 'py';
          }
          this._refreshDirectEditor();
          this.scheduleAutosave();
          this.toast(`Fichier .hex importé (${extracted.name}) sur ${b.name}`, 'info');
          if (this.simRunning) this._restartBoardRuntime(b);
        } catch (err) {
          this.toast(`Import .hex : ${err.message}`, 'error');
        }
      } else if (lower.endsWith('.py')) {
        b.codePy = text;
        b.lang = 'py';
        this.mcBridge.importCode(b.id, b.name, b.role, b.codeTs, b.codePy);
        this._refreshDirectEditor();
        this.scheduleAutosave();
        this.toast(`Fichier Python importé : ${file.name}`, 'info');
        if (this.simRunning) this._restartBoardRuntime(b);
      } else {
        b.codeTs = text;
        b.lang = 'ts';
        this.mcBridge.importCode(b.id, b.name, b.role, b.codeTs, b.codePy);
        this._refreshDirectEditor();
        this.scheduleAutosave();
        this.toast(`Code TS/JS importé : ${file.name}`, 'info');
        if (this.simRunning) this._restartBoardRuntime(b);
      }
    }

    async exportActiveBoardHex() {
      const b = this.getBoard(this.activeBoardId);
      if (!b) return;
      if (this.ideView === 'code') this._commitDirectEditorText();

      // If MakeCode iframe is ready, ask MakeCode to compile a real flashable ARM Universal Hex!
      if (b.mcReady && this.mcBridge.requestCompileHex(b.id)) {
        this.toast(`Compilation Universal .hex via MakeCode (${b.name})…`, 'info');
        return;
      }

      // Fallback: build a valid PXT source-embedded .hex importable directly in MakeCode
      const files = {
        'pxt.json': this.mcBridge.buildPxtJson(b.name, b.role),
        'main.ts': b.codeTs,
        'main.py': b.codePy,
        'main.blocks': '<xml xmlns="https://developers.google.com/blockly/xml"></xml>'
      };
      const hexStr = await global.MicrobitHexCodec.buildPortablePxtHex(files, b.name);
      const safe = b.name.replace(/[^a-zA-Z0-9_-]/g, '_');
      this._triggerDownload(hexStr, `${safe}.hex`, 'application/octet-stream');
      this.toast(`Fichier .hex PXT exporté (${safe}.hex) — importable dans MakeCode pour flash réel.`, 'info');
    }

    _triggerDownload(content, filename, mime) {
      const blob = new Blob([content], { type: mime });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }

    _appendRadioPacket(entry) {
      this.radioPacketCount++;
      document.getElementById('radio-count-badge').textContent = `(${this.radioPacketCount})`;
      const list = document.getElementById('radio-log-list');
      if (this.radioPacketCount === 1) list.innerHTML = '';

      const row = document.createElement('div');
      row.className = 'log-row';
      const payload = entry.kind === 'value'
        ? `${entry.name} = ${entry.value}`
        : `${entry.kind}: ${entry.value}`;
      const rxText = entry.deliveredTo.length ? `→ ${entry.deliveredTo.join(', ')}` : '→ (aucun récepteur)';
      row.innerHTML = `<span class="log-time">${entry.time}</span><span class="log-tag">[G${entry.group}] ${entry.fromName}</span><span class="log-val">${payload} <span style="color:var(--text-muted)">${rxText}</span></span>`;
      list.prepend(row);
      while (list.children.length > 80) list.removeChild(list.lastChild);
    }

    _appendSerialLog(srcName, msg) {
      const list = document.getElementById('serial-log-list');
      const t = new Date().toLocaleTimeString('fr-FR', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const row = document.createElement('div');
      row.className = 'log-row';
      const isErr = msg.startsWith('[ERR]');
      row.innerHTML = `<span class="log-time">${t}</span><span class="log-tag">${srcName}</span><span class="${isErr ? 'log-err' : 'log-val'}"></span>`;
      row.lastElementChild.textContent = msg;
      list.prepend(row);
      while (list.children.length > 100) list.removeChild(list.lastChild);
      if (isErr) {
        this.toast(`${srcName} : ${msg.replace(/^\[ERR\]\s*/, '')}`, 'error');
        const active = this.getBoard(this.activeBoardId);
        if (active && active.name === srcName) {
          this._refreshDirectEditor();
        }
      }
    }

    toast(message, type = 'success') {
      const stack = document.getElementById('toast-stack');
      // Avoid stacking identical toasts
      for (const child of Array.from(stack.children)) {
        if (child.textContent === message) return;
      }
      while (stack.children.length >= 2) {
        stack.removeChild(stack.firstChild);
      }
      const el = document.createElement('div');
      el.className = 'toast' + (type === 'error' ? ' is-error' : type === 'info' ? ' is-info' : '');
      el.textContent = message;
      stack.appendChild(el);
      setTimeout(() => el.remove(), 3000);
    }

    _openAddBoardModal() {
      const modal = document.getElementById('add-board-modal');
      document.getElementById('new-board-name').value = `micro:bit #${this.boards.length + 1}`;
      modal.classList.add('is-open');
    }

    _bindUI() {
      // Transport buttons
      document.getElementById('btn-run').addEventListener('click', () => this.startSimulation());
      document.getElementById('btn-pause').addEventListener('click', () => this.pauseSimulation());
      document.getElementById('btn-step').addEventListener('click', () => this.stepSimulation());
      document.getElementById('btn-stop').addEventListener('click', () => this.stopSimulation());
      document.getElementById('btn-reset-pos').addEventListener('click', () => this.resetRobotsPosition());

      // Preset loader
      document.getElementById('btn-load-preset').addEventListener('click', () => {
        const id = document.getElementById('preset-select').value;
        this.loadPreset(id, true);
      });
      document.getElementById('preset-select').addEventListener('change', (e) => {
        this.loadPreset(e.target.value, true);
      });

      // Audio Mute
      document.getElementById('btn-mute').addEventListener('click', (e) => {
        const muted = !global.MicrobitAudio.muted;
        global.MicrobitAudio.setMuted(muted);
        e.currentTarget.textContent = muted ? '🔇' : '🔊';
      });

      // Full Project Management: New / Import / Export (.mqproj.json)
      document.getElementById('btn-new-project').addEventListener('click', () => this.newBlankProject());
      const projInput = document.getElementById('project-import-input');
      document.getElementById('btn-import-project').addEventListener('click', () => projInput.click());
      projInput.addEventListener('change', () => {
        if (projInput.files[0]) this.importFullProjectFile(projInput.files[0]);
        projInput.value = '';
      });
      document.getElementById('btn-export-project').addEventListener('click', () => this.exportFullProject());

      // Save automatically when leaving or closing tab
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') this.scheduleAutosave(true);
      });
      window.addEventListener('beforeunload', () => {
        this.scheduleAutosave(true);
      });

      // Import / Export .hex
      const fileInput = document.getElementById('file-import-input');
      document.getElementById('btn-import-file').addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', () => {
        if (fileInput.files[0]) this.importUploadedFile(fileInput.files[0]);
        fileInput.value = '';
      });
      document.getElementById('btn-export-hex').addEventListener('click', () => this.exportActiveBoardHex());

      // Drag & drop files anywhere on page
      const dropOverlay = document.getElementById('drop-overlay');
      let dragDepth = 0;
      window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; dropOverlay.classList.add('is-visible'); });
      window.addEventListener('dragover', (e) => e.preventDefault());
      window.addEventListener('dragleave', () => { dragDepth--; if (dragDepth <= 0) { dragDepth = 0; dropOverlay.classList.remove('is-visible'); } });
      window.addEventListener('drop', (e) => {
        e.preventDefault();
        dragDepth = 0;
        dropOverlay.classList.remove('is-visible');
        if (e.dataTransfer.files && e.dataTransfer.files[0]) {
          this.importUploadedFile(e.dataTransfer.files[0]);
        }
      });

      // Live-sync Direct Code Editor textarea to active board on every edit/paste
      document.getElementById('code-textarea').addEventListener('input', () => {
        this._commitDirectEditorText();
        this.scheduleAutosave();
      });

      // IDE View Switcher (MakeCode iframe vs Direct Code Editor)
      document.querySelectorAll('#ide-view-switch button').forEach(btn => {
        btn.addEventListener('click', async () => {
          const prevView = this.ideView;
          if (prevView === 'code' && btn.dataset.view !== 'code') {
            this._commitDirectEditorText();
          }
          this.ideView = btn.dataset.view;
          document.querySelectorAll('#ide-view-switch button').forEach(b => b.classList.toggle('is-active', b === btn));
          const mcHost = document.getElementById('makecode-host');
          const codeWrap = document.getElementById('code-editor-wrap');
          if (this.ideView === 'code') {
            if (prevView === 'makecode' && this.activeBoardId) {
              const active = this.getBoard(this.activeBoardId);
              if (active && !active.directDirty) {
                await this.mcBridge.requestSaveAsync(this.activeBoardId, 350);
              }
            }
            mcHost.style.display = 'none';
            codeWrap.classList.add('is-visible');
            this._refreshDirectEditor();
          } else {
            codeWrap.classList.remove('is-visible');
            mcHost.style.display = 'block';
            // Push any board edited in Code Direct into its MakeCode iframe so it stays in sync
            for (const b of this.boards) {
              if (b.directDirty) {
                this.mcBridge.importCode(b.id, b.name, b.role, b.codeTs, b.codePy);
                b.directDirty = false;
              }
            }
          }
        });
      });

      // Language Switcher (Blocks / TS / Python)
      document.querySelectorAll('#mc-lang-switch button').forEach(btn => {
        btn.addEventListener('click', () => {
          const lang = btn.dataset.lang;
          const b = this.getBoard(this.activeBoardId);
          if (!b) return;
          this._commitDirectEditorText();
          if (lang === 'blocks') {
            this.mcBridge.switchEditor(b.id, 'blocks');
            // Switch to MakeCode view so blocks are visible
            document.querySelector('#ide-view-switch button[data-view="makecode"]').click();
          } else {
            b.lang = lang;
            this.mcBridge.switchEditor(b.id, lang);
            this._refreshDirectEditor();
          }
          document.querySelectorAll('#mc-lang-switch button').forEach(x => x.classList.toggle('is-active', x === btn));
        });
      });

      document.getElementById('btn-mc-ext').addEventListener('click', () => {
        if (this.activeBoardId) this.mcBridge.openExtensions(this.activeBoardId);
      });
      document.getElementById('btn-sync-mc').addEventListener('click', async () => {
        if (!this.activeBoardId) return;
        const b = this.getBoard(this.activeBoardId);
        if (b) b.directDirty = false;
        const ok = await this.mcBridge.requestSaveAsync(this.activeBoardId, 800);
        if (ok) {
          this._refreshDirectEditor();
          this.toast('Code MakeCode synchronisé !', 'success');
        } else {
          this.toast('MakeCode encore en chargement ou aucune modification.', 'info');
        }
      });

      document.getElementById('btn-push-to-mc').addEventListener('click', () => {
        const b = this.getBoard(this.activeBoardId);
        if (!b) return;
        this._commitDirectEditorText();
        b.directDirty = false;
        this.mcBridge.importCode(b.id, b.name, b.role, b.codeTs, b.codePy);
        this.toast('Code envoyé vers Microsoft MakeCode !', 'info');
      });

      document.getElementById('btn-apply-run').addEventListener('click', () => {
        this._commitDirectEditorText();
        this.startSimulation();
      });

      // Camera mode buttons
      document.querySelectorAll('#cam-mode-bar button').forEach(btn => {
        btn.addEventListener('click', () => {
          document.querySelectorAll('#cam-mode-bar button').forEach(x => x.classList.toggle('is-active', x === btn));
          this.scene3D.setCameraMode(btn.dataset.cam);
        });
      });

      // Quick preset track selector (preserves per-track drawings & syncs ENTIRE map over LAN!)
      document.getElementById('quick-track-select').addEventListener('change', (e) => {
        this._sceneUpdatedAt = Date.now();
        this.scene3D.selectObstacle(null);
        this.trackSurface.loadPresetTrack(e.target.value, this.scene3D.lineWidthMm, {
          onRestored: () => {
            if (this.scene3D) this.scene3D.syncObstacles();
            this.resetRobotsPosition();
            this.scheduleAutosave();
            if (this.multiplayer && this.multiplayer.inArena) {
              this.multiplayer.broadcastScene(this._getLocalSceneSnapshot());
            }
          }
        });
      });

      // Visual overlays
      document.getElementById('btn-toggle-us').addEventListener('click', (e) => {
        this.scene3D.showUltrasonic = !this.scene3D.showUltrasonic;
        e.currentTarget.classList.toggle('is-active', this.scene3D.showUltrasonic);
      });
      document.getElementById('btn-toggle-trail').addEventListener('click', (e) => {
        this.scene3D.showTrail = !this.scene3D.showTrail;
        e.currentTarget.classList.toggle('is-active', this.scene3D.showTrail);
      });
      document.getElementById('btn-clear-trail').addEventListener('click', () => this.scene3D.clearTrail());

      // Expand / Shrink 3D Simulation Viewport
      const expandBtn = document.getElementById('btn-expand-sim');
      const setSimExpanded = (expanded) => {
        const ws = document.getElementById('workspace');
        const drawer = document.getElementById('studio-drawer');
        const drawerBtn = document.getElementById('btn-drawer-toggle');
        ws.classList.toggle('is-sim-expanded', expanded);
        expandBtn.classList.toggle('is-active', expanded);
        expandBtn.textContent = expanded ? '⤢ Réduire' : '⛶ Agrandir';
        if (expanded) {
          this._prevDrawerCollapsed = drawer.classList.contains('is-collapsed');
          drawer.classList.add('is-collapsed');
          drawerBtn.textContent = '▴';
        } else if (this._prevDrawerCollapsed === false) {
          drawer.classList.remove('is-collapsed');
          drawerBtn.textContent = '▾';
        }
        this.scene3D.resize();
      };
      expandBtn.addEventListener('click', () => {
        const isExp = document.getElementById('workspace').classList.contains('is-sim-expanded');
        setSimExpanded(!isExp);
      });
      window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && document.getElementById('workspace').classList.contains('is-sim-expanded')) {
          setSimExpanded(false);
        }
      });

      // Toggle Track Editor Mode
      document.getElementById('btn-toggle-editor').addEventListener('click', (e) => {
        const active = !this.scene3D.editorActive;
        this.scene3D.setEditorMode(active);
        if (!active) this.scene3D.selectObstacle(null);
        e.currentTarget.classList.toggle('btn-active', active);
        document.getElementById('track-editor-bar').classList.toggle('is-visible', active);
        document.getElementById('vp-hint').textContent = active
          ? 'Éditeur 3D (Tinkercad) : Placez des ponts/plateformes · Mode Sélection : glisser = déplacer · Alt = monter/baisser · Shift = pivoter'
          : 'Glisser le robot pour déplacer · Molette/Shift pour pivoter · Cliquer A / B / Logo sur le micro:bit 3D';
      });

      // Track Editor tools
      document.querySelectorAll('#track-editor-bar [data-tool]').forEach(btn => {
        btn.addEventListener('click', () => {
          document.querySelectorAll('#track-editor-bar [data-tool]').forEach(x => x.classList.remove('btn-active'));
          btn.classList.add('btn-active');
          this.scene3D.setEditorMode(true, btn.dataset.tool);
        });
      });

      // Tinkercad 3D Object Inspector bindings
      this._bindTinkercadInspector();

      const lwSlider = document.getElementById('te-line-width');
      lwSlider.addEventListener('input', () => {
        this.scene3D.lineWidthMm = Number(lwSlider.value);
        document.getElementById('te-line-width-val').textContent = `${lwSlider.value}mm`;
      });

      document.getElementById('te-clear-floor').addEventListener('click', () => {
        this._sceneUpdatedAt = Date.now();
        this.trackSurface.floorModified = true;
        this.trackSurface.clearFloor();
        this.trackSurface.obstacles = [];
        this.scene3D.selectObstacle(null);
        this.trackSurface.refreshImageData();
        if (this.multiplayer && this.multiplayer.inArena) {
          this.multiplayer.broadcastScene(this._getLocalSceneSnapshot());
        }
      });

      const teImgInput = document.getElementById('te-img-input');
      document.getElementById('te-import-img').addEventListener('click', () => teImgInput.click());
      teImgInput.addEventListener('change', () => {
        const f = teImgInput.files[0];
        if (!f) return;
        const img = new Image();
        img.onload = () => {
          this._sceneUpdatedAt = Date.now();
          this.trackSurface.floorModified = true;
          this.trackSurface.importImage(img);
          if (this.multiplayer && this.multiplayer.inArena) {
            this.multiplayer.broadcastScene(this._getLocalSceneSnapshot());
          }
          this.toast('Image piste importée comme texture physique IR !', 'info');
        };
        img.src = URL.createObjectURL(f);
        teImgInput.value = '';
      });

      document.getElementById('te-export-json').addEventListener('click', () => {
        this._triggerDownload(this.trackSurface.exportJSON(), 'maqueen_track.json', 'application/json');
        this.toast('Piste & obstacles exportés en JSON', 'info');
      });

      const teJsonInput = document.getElementById('te-json-input');
      document.getElementById('te-import-json').addEventListener('click', () => teJsonInput.click());
      teJsonInput.addEventListener('change', async () => {
        const f = teJsonInput.files[0];
        if (!f) return;
        try {
          await this.trackSurface.importJSON(await f.text());
          this._sceneUpdatedAt = Date.now();
          this.trackSurface.floorModified = true;
          this.scene3D.selectObstacle(null);
          this.resetRobotsPosition();
          if (this.multiplayer && this.multiplayer.inArena) {
            this.multiplayer.broadcastScene(this._getLocalSceneSnapshot());
          }
          this.toast('Piste JSON chargée avec succès', 'info');
        } catch (err) {
          this.toast('Erreur JSON piste : ' + err.message, 'error');
        }
        teJsonInput.value = '';
      });

      // Toggle Gamepad Dock
      document.getElementById('btn-toggle-gamepad').addEventListener('click', (e) => {
        const gp = document.getElementById('pane-gamepad');
        const hidden = gp.classList.toggle('is-hidden');
        e.currentTarget.classList.toggle('btn-active', !hidden);
        this.scene3D.resize();
      });

      // Bottom Drawer Tabs & Collapse
      document.querySelectorAll('#drawer-tabs .drawer-tab').forEach(tab => {
        tab.addEventListener('click', () => {
          document.querySelectorAll('#drawer-tabs .drawer-tab').forEach(x => x.classList.toggle('is-active', x === tab));
          document.querySelectorAll('.drawer-panel').forEach(p => p.classList.toggle('is-active', p.id === `panel-${tab.dataset.tab}`));
          document.getElementById('studio-drawer').classList.remove('is-collapsed');
          this.scene3D.resize();
        });
      });

      document.getElementById('btn-drawer-toggle').addEventListener('click', (e) => {
        const d = document.getElementById('studio-drawer');
        const collapsed = d.classList.toggle('is-collapsed');
        e.currentTarget.textContent = collapsed ? '▴' : '▾';
        this.scene3D.resize();
      });

      document.getElementById('btn-clear-radio').addEventListener('click', () => {
        this.radioBus.clearLog();
        this.radioPacketCount = 0;
        document.getElementById('radio-count-badge').textContent = '(0)';
        document.getElementById('radio-log-list').innerHTML = '';
      });

      document.getElementById('btn-clear-serial').addEventListener('click', () => {
        document.getElementById('serial-log-list').innerHTML = '';
      });

      // Physics Calibration Sliders
      const bindPhysSlider = (id, valId, paramKey, transform, fmt) => {
        const sl = document.getElementById(id);
        sl.addEventListener('input', () => {
          const raw = Number(sl.value);
          document.getElementById(valId).textContent = fmt(raw);
          for (const b of this.boards) {
            if (b.physics) b.physics.setParam(paramKey, transform(raw));
          }
          this.scheduleAutosave();
        });
      };
      bindPhysSlider('sl-voltage', 'val-voltage', 'batteryVoltage', v => v, v => `${v.toFixed(1)} V`);
      bindPhysSlider('sl-mass', 'val-mass', 'mass', v => v / 1000, v => `${v} g`);
      bindPhysSlider('sl-grip', 'val-grip', 'grip', v => v, v => v.toFixed(2));
      bindPhysSlider('sl-asym', 'val-asym', 'motorAsymmetry', v => v / 100, v => `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`);
      bindPhysSlider('sl-deadzone', 'val-deadzone', 'pwmDeadzone', v => v, v => `${v} PWM`);
      bindPhysSlider('sl-tau', 'val-tau', 'motorTau', v => v / 1000, v => `${v} ms`);

      document.getElementById('btn-reset-phys').addEventListener('click', () => {
        const defaults = { 'sl-voltage': 4.5, 'sl-mass': 128, 'sl-grip': 0.85, 'sl-asym': 2.8, 'sl-deadzone': 24, 'sl-tau': 75 };
        for (const [k, v] of Object.entries(defaults)) {
          const el = document.getElementById(k);
          el.value = v;
          el.dispatchEvent(new Event('input'));
        }
        this.toast('Paramètres physiques Maqueen Lite V4.2 restaurés', 'info');
      });

      // Add micro:bit Modal
      const modal = document.getElementById('add-board-modal');
      document.getElementById('btn-cancel-add-board').addEventListener('click', () => modal.classList.remove('is-open'));
      document.getElementById('btn-confirm-add-board').addEventListener('click', () => {
        const name = document.getElementById('new-board-name').value.trim() || `micro:bit #${this.boards.length + 1}`;
        const role = document.getElementById('new-board-role').value;
        const nb = this.addBoard({ name, role });
        this.selectBoard(nb.id);
        this.scheduleAutosave();
        modal.classList.remove('is-open');
        this.toast(`Carte ajoutée : ${nb.name}`, 'info');
      });

      // Automatic LAN Arena Controls (Topbar button, LAN header bar, and Drawer tab)
      if (this.multiplayer) {
        const autoBtn = document.getElementById('btn-lan-auto');
        const leaveBarBtn = document.getElementById('btn-lan-leave-bar');
        const fullLanBtn = document.getElementById('btn-lan-fullscreen');
        const nameIn = document.getElementById('mp-player-name');
        const roomIn = document.getElementById('mp-room-input');
        const joinBtn = document.getElementById('btn-mp-join');
        const leaveBtn = document.getElementById('btn-mp-leave');
        const applyRoomBtn = document.getElementById('btn-mp-apply-room');
        const autoRoomBtn = document.getElementById('btn-mp-auto-room');

        if (autoBtn) {
          autoBtn.addEventListener('click', () => {
            if (this.multiplayer.inArena) this.leaveLanArena();
            else this.enterLanArena();
          });
        }
        if (leaveBarBtn) {
          leaveBarBtn.addEventListener('click', () => this.leaveLanArena());
        }
        if (fullLanBtn) {
          fullLanBtn.addEventListener('click', () => {
            const expBtn = document.getElementById('btn-expand-sim');
            if (expBtn) expBtn.click();
          });
        }
        if (joinBtn) {
          joinBtn.addEventListener('click', () => this.enterLanArena());
        }
        if (leaveBtn) {
          leaveBtn.addEventListener('click', () => this.leaveLanArena());
        }
        if (nameIn) {
          nameIn.value = this.multiplayer.playerName;
          nameIn.addEventListener('change', () => {
            this.multiplayer.setPlayerName(nameIn.value);
          });
        }
        if (applyRoomBtn && roomIn) {
          applyRoomBtn.addEventListener('click', () => {
            const code = roomIn.value.trim().toUpperCase();
            roomIn.value = code;
            this.multiplayer.setCustomRoom(code);
            this.toast(code ? `Salon privé activé : ${code}` : 'Détection automatique Wi-Fi LAN activée', 'info');
          });
        }
        if (autoRoomBtn && roomIn) {
          autoRoomBtn.addEventListener('click', () => {
            roomIn.value = '';
            this.multiplayer.setCustomRoom('');
            this.toast('Retour à la détection automatique du réseau local', 'info');
          });
        }
      }

      // Resizable Splitters
      this._initSplitters();
    }

    _broadcastObstaclesLan(force = false) {
      if (!this._applyingRemoteScene && !this._restoring && this.multiplayer && this.multiplayer.inArena) {
        this.multiplayer.broadcastObstacles(this.trackSurface.obstacles, force);
      }
    }

    _getSelectedObstacle() {
      const id = this.scene3D ? this.scene3D.selectedObstacleId : null;
      if (!id) return null;
      return this.trackSurface.obstacles.find(o => o.id === id) || null;
    }

    _refreshSelectedObstacleInspector() {
      const obs = this._getSelectedObstacle();
      this._updateTinkercadInspector(obs);
    }

    _updateTinkercadInspector(obs) {
      const panel = document.getElementById('tinkercad-inspector');
      if (!panel) return;
      if (!obs) {
        panel.classList.remove('is-visible');
        return;
      }
      panel.classList.add('is-visible');

      const TYPE_LABELS = {
        bridge: '🌉 Pont 3D',
        platform: '▬ Plateforme',
        ramp: '◢ Rampe 3D',
        prism: '▲ Prisme 3D',
        box: '■ Cube / Mur',
        cone: '▲ Plot',
        cylinder: '● Cylindre'
      };
      const titleEl = document.getElementById('tc-obj-title');
      if (titleEl) titleEl.textContent = TYPE_LABELS[obs.type] || 'Objet 3D';

      const yCm = Math.round(((obs.y || 0) * 100) * 2) / 2;
      const slY = document.getElementById('tc-sl-y');
      const valY = document.getElementById('tc-val-y');
      if (slY) slY.value = yCm;
      if (valY) valY.textContent = `${yCm.toFixed(1)} cm`;

      const isRound = (obs.type === 'cone' || obs.type === 'cylinder');
      const wCm = Math.round((isRound ? (obs.radius || 0.05) * 200 : (obs.w || 0.24) * 100));
      const dCm = Math.round((isRound ? (obs.radius || 0.05) * 200 : (obs.d || 0.32) * 100));
      const hCm = Math.round(((obs.h || 0.05) * 100) * 2) / 2;

      const slW = document.getElementById('tc-sl-w');
      const slD = document.getElementById('tc-sl-d');
      const slH = document.getElementById('tc-sl-h');
      if (slW) slW.value = wCm;
      if (slD) { slD.value = dCm; slD.disabled = isRound; }
      if (slH) slH.value = hCm;
      const valW = document.getElementById('tc-val-w');
      const valD = document.getElementById('tc-val-d');
      const valH = document.getElementById('tc-val-h');
      if (valW) valW.textContent = `${wCm}cm`;
      if (valD) valD.textContent = isRound ? '—' : `${dCm}cm`;
      if (valH) valH.textContent = `${hCm}cm`;

      let deg = Math.round(((obs.rot || 0) * 180) / Math.PI);
      while (deg > 180) deg -= 360;
      while (deg < -180) deg += 360;
      const slRot = document.getElementById('tc-sl-rot');
      const valRot = document.getElementById('tc-val-rot');
      if (slRot) slRot.value = deg;
      if (valRot) valRot.textContent = `${deg}°`;

      const curCol = (obs.color || '').toLowerCase();
      document.querySelectorAll('#tc-swatches .tc-swatch').forEach(sw => {
        sw.classList.toggle('is-active', (sw.dataset.color || '').toLowerCase() === curCol);
      });
    }

    _bindTinkercadInspector() {
      const applyEdit = (mutator, forceLan = false) => {
        const obs = this._getSelectedObstacle();
        if (!obs) return;
        mutator(obs);
        this.scene3D.syncObstacles();
        this._updateTinkercadInspector(obs);
        this.scheduleAutosave();
        this._broadcastObstaclesLan(forceLan);
      };

      const slY = document.getElementById('tc-sl-y');
      if (slY) {
        slY.addEventListener('input', () => applyEdit(o => { o.y = Number(slY.value) / 100; }, false));
        slY.addEventListener('change', () => this._broadcastObstaclesLan(true));
      }
      const btnYDown = document.getElementById('tc-y-down');
      if (btnYDown) {
        btnYDown.addEventListener('click', () => applyEdit(o => { o.y = Math.max(0, Math.round(((o.y || 0) - 0.01) * 200) / 200); }, true));
      }
      const btnYUp = document.getElementById('tc-y-up');
      if (btnYUp) {
        btnYUp.addEventListener('click', () => applyEdit(o => { o.y = Math.min(0.25, Math.round(((o.y || 0) + 0.01) * 200) / 200); }, true));
      }

      const slW = document.getElementById('tc-sl-w');
      if (slW) {
        slW.addEventListener('input', () => applyEdit(o => {
          const m = Number(slW.value) / 100;
          if (o.type === 'cone' || o.type === 'cylinder') o.radius = m * 0.5;
          else o.w = m;
        }, false));
        slW.addEventListener('change', () => this._broadcastObstaclesLan(true));
      }

      const slD = document.getElementById('tc-sl-d');
      if (slD) {
        slD.addEventListener('input', () => applyEdit(o => {
          if (o.type !== 'cone' && o.type !== 'cylinder') o.d = Number(slD.value) / 100;
        }, false));
        slD.addEventListener('change', () => this._broadcastObstaclesLan(true));
      }

      const slH = document.getElementById('tc-sl-h');
      if (slH) {
        slH.addEventListener('input', () => applyEdit(o => { o.h = Number(slH.value) / 100; }, false));
        slH.addEventListener('change', () => this._broadcastObstaclesLan(true));
      }

      const slRot = document.getElementById('tc-sl-rot');
      if (slRot) {
        slRot.addEventListener('input', () => applyEdit(o => { o.rot = (Number(slRot.value) * Math.PI) / 180; }, false));
        slRot.addEventListener('change', () => this._broadcastObstaclesLan(true));
      }
      const btnRotL = document.getElementById('tc-rot-left');
      if (btnRotL) {
        btnRotL.addEventListener('click', () => applyEdit(o => { o.rot = (o.rot || 0) - Math.PI / 4; }, true));
      }
      const btnRotR = document.getElementById('tc-rot-right');
      if (btnRotR) {
        btnRotR.addEventListener('click', () => applyEdit(o => { o.rot = (o.rot || 0) + Math.PI / 4; }, true));
      }

      document.querySelectorAll('#tc-swatches .tc-swatch').forEach(sw => {
        sw.addEventListener('click', () => applyEdit(o => { o.color = sw.dataset.color; }, true));
      });

      const btnDup = document.getElementById('tc-dup');
      if (btnDup) {
        btnDup.addEventListener('click', () => {
          const obs = this._getSelectedObstacle();
          if (!obs) return;
          const copy = Object.assign({}, obs, {
            id: 'obs_' + Math.random().toString(36).slice(2, 8),
            x: Math.max(-0.9, Math.min(0.9, (obs.x || 0) + 0.12)),
            z: Math.max(-0.9, Math.min(0.9, (obs.z || 0) + 0.12))
          });
          this.trackSurface.obstacles.push(copy);
          this.scene3D.syncObstacles();
          this.scene3D.selectObstacle(copy.id);
          this.scheduleAutosave();
          this._broadcastObstaclesLan(true);
        });
      }

      const btnDel = document.getElementById('tc-del');
      if (btnDel) {
        btnDel.addEventListener('click', () => {
          const obs = this._getSelectedObstacle();
          if (!obs) return;
          this.trackSurface.removeObstacle(obs.id);
          this.scene3D.selectObstacle(null);
        });
      }

      const btnClose = document.getElementById('tc-close');
      if (btnClose) {
        btnClose.addEventListener('click', () => {
          this.scene3D.selectObstacle(null);
        });
      }
    }

    _initSplitters() {
      const bindSplitter = (splitterId, targetEl, invert = false) => {
        const sp = document.getElementById(splitterId);
        let active = false;
        let startX = 0;
        let startW = 0;
        sp.addEventListener('pointerdown', (e) => {
          active = true;
          startX = e.clientX;
          startW = targetEl.getBoundingClientRect().width;
          sp.classList.add('is-dragging');
          document.body.style.userSelect = 'none';
          // Prevent iframes from swallowing pointer events during resize
          document.querySelectorAll('iframe').forEach(f => (f.style.pointerEvents = 'none'));
        });
        window.addEventListener('pointermove', (e) => {
          if (!active) return;
          const dx = e.clientX - startX;
          const newW = Math.max(240, Math.min(window.innerWidth * 0.65, startW + (invert ? -dx : dx)));
          targetEl.style.width = `${newW}px`;
          this.scene3D.resize();
        });
        window.addEventListener('pointerup', () => {
          if (!active) return;
          active = false;
          sp.classList.remove('is-dragging');
          document.body.style.userSelect = '';
          document.querySelectorAll('iframe').forEach(f => (f.style.pointerEvents = 'auto'));
        });
      };
      bindSplitter('splitter-left', document.getElementById('pane-ide'), false);
      bindSplitter('splitter-right', document.getElementById('pane-gamepad'), true);

      // Horizontal splitter to resize 3D Simulation Viewport vs Bottom Telemetry Drawer
      const spBottom = document.getElementById('splitter-bottom');
      const drawerEl = document.getElementById('studio-drawer');
      const stageEl = document.getElementById('pane-stage');
      if (spBottom && drawerEl && stageEl) {
        let activeH = false;
        let startY = 0;
        let startH = 0;
        spBottom.addEventListener('pointerdown', (e) => {
          activeH = true;
          startY = e.clientY;
          drawerEl.classList.remove('is-collapsed');
          document.getElementById('btn-drawer-toggle').textContent = '▾';
          startH = drawerEl.getBoundingClientRect().height;
          spBottom.classList.add('is-dragging');
          document.body.style.userSelect = 'none';
          document.querySelectorAll('iframe').forEach(f => (f.style.pointerEvents = 'none'));
        });
        window.addEventListener('pointermove', (e) => {
          if (!activeH) return;
          const dy = e.clientY - startY;
          const maxH = Math.max(200, stageEl.getBoundingClientRect().height * 0.65);
          const newH = Math.max(36, Math.min(maxH, startH - dy));
          drawerEl.style.height = `${newH}px`;
          if (newH <= 42) {
            drawerEl.classList.add('is-collapsed');
            document.getElementById('btn-drawer-toggle').textContent = '▴';
          } else {
            drawerEl.classList.remove('is-collapsed');
            document.getElementById('btn-drawer-toggle').textContent = '▾';
          }
          this.scene3D.resize();
        });
        window.addEventListener('pointerup', () => {
          if (!activeH) return;
          activeH = false;
          spBottom.classList.remove('is-dragging');
          document.body.style.userSelect = '';
          document.querySelectorAll('iframe').forEach(f => (f.style.pointerEvents = 'auto'));
        });
      }
    }

    _updateIRZoomCanvas(physics) {
      const canvas = document.getElementById('ir-zoom-canvas');
      if (!canvas || !physics) return;
      const ctx = canvas.getContext('2d');
      const w = canvas.width;
      const h = canvas.height;

      // Sample a 6cm x 4.7cm patch centered under Maqueen's IR nose, rotated with robot heading!
      const posCenter = physics.getWorldPointFromLocal(0, physics.params.irForwardOffset);
      const pxPerM = this.trackSurface.pxPerMeter;
      const srcCenter = this.trackSurface.worldToPx(posCenter.x, posCenter.z);

      ctx.save();
      ctx.fillStyle = '#0b0e14';
      ctx.fillRect(0, 0, w, h);
      ctx.translate(w / 2, h / 2);
      // Rotate so robot's forward (+Z local) points UP on the PIP canvas
      // World forward is (sin(theta), cos(theta)); in canvas coords +Y is +Z world, +X is +X world.
      // So forward vector on track canvas is (sin(theta), cos(theta)), angle from +Y is theta.
      // To point it UP (-Y canvas), rotate by (theta - PI)
      ctx.rotate(physics.theta - Math.PI);
      const scale = 1.9;
      ctx.scale(scale, scale);
      ctx.drawImage(this.trackSurface.canvas, -srcCenter.px, -srcCenter.py);
      ctx.restore();

      // Draw exact IR Left & Right sensor reticles (spaced +/- 7.25mm * scale * pxPerM/1000)
      const halfSpanPx = physics.params.irHalfSpacing * pxPerM * scale;
      // Left sensor is on left side of PIP (-X), Right on (+X)
      const drawReticle = (cx, cy, val) => {
        ctx.beginPath();
        ctx.arc(cx, cy, 7, 0, Math.PI * 2);
        ctx.strokeStyle = val === 0 ? '#10b981' : '#ef4444';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = val === 0 ? 'rgba(16,185,129,0.35)' : 'rgba(239,68,68,0.22)';
        ctx.fill();
      };
      drawReticle(w / 2 - halfSpanPx, h / 2, physics.irLeft);
      drawReticle(w / 2 + halfSpanPx, h / 2, physics.irRight);

      // Update PIP readout badges
      const elL = document.getElementById('pip-ir-l');
      const elR = document.getElementById('pip-ir-r');
      elL.textContent = String(physics.irLeft);
      elL.className = physics.irLeft === 0 ? 'ir-badge-0' : 'ir-badge-1';
      elR.textContent = String(physics.irRight);
      elR.className = physics.irRight === 0 ? 'ir-badge-0' : 'ir-badge-1';
    }

    _updateTelemetryUI(physics) {
      if (!physics) return;
      const vCmS = physics.vForward * 100;
      const latCmS = Math.abs(physics.vLateral) * 100;
      const omegaDeg = (physics.omega * 180) / Math.PI;
      const headingDeg = (((physics.theta * 180) / Math.PI) % 360 + 360) % 360;

      document.getElementById('tel-speed').textContent = `${vCmS.toFixed(1)} cm/s`;
      document.getElementById('tel-slip').textContent = `Dérive lat.: ${latCmS.toFixed(1)} cm/s`;
      document.getElementById('tel-omega').textContent = `${omegaDeg.toFixed(0)} deg/s`;
      document.getElementById('tel-heading').textContent = `Cap: ${headingDeg.toFixed(0)}°`;

      document.getElementById('tel-m1').textContent = `${physics.cmdLeft} PWM`;
      document.getElementById('tel-m2').textContent = `${physics.cmdRight} PWM`;
      document.getElementById('bar-m1').style.width = `${(Math.abs(physics.cmdLeft) / 255) * 100}%`;
      document.getElementById('bar-m1').style.background = physics.cmdLeft < 0 ? '#f59e0b' : '#10b981';
      document.getElementById('bar-m2').style.width = `${(Math.abs(physics.cmdRight) / 255) * 100}%`;
      document.getElementById('bar-m2').style.background = physics.cmdRight < 0 ? '#f59e0b' : '#10b981';

      document.getElementById('tel-ir').textContent = `G:${physics.irLeft} · D:${physics.irRight}`;
      document.getElementById('tel-ir-lum').textContent = `Lum: ${Math.round(physics.irLeftLum * 100)}% / ${Math.round(physics.irRightLum * 100)}%`;
      document.getElementById('tel-us').textContent = `${physics.ultrasonicCm} cm`;
      document.getElementById('tel-pos').textContent = `X:${(physics.x * 100).toFixed(1)} Z:${(physics.z * 100).toFixed(1)} cm`;
    }

    _loop(now) {
      const dt = Math.min(0.05, Math.max(0.001, (now - this._lastFrameTime) / 1000));
      this._lastFrameTime = now;

      // FPS measurement
      this._fpsFrames++;
      if (now - this._fpsLast >= 500) {
        this._currentFps = Math.round((this._fpsFrames * 1000) / (now - this._fpsLast));
        this._fpsFrames = 0;
        this._fpsLast = now;
        document.getElementById('fps-badge').textContent = `${this._currentFps} FPS · 240 Hz`;
      }

      // 1. Update Gamepad UI + Keyboard + Web Gamepad API
      const gpBoard = this.getGamepadBoard();
      this.gamepadUI.update(gpBoard ? gpBoard.runtime.state : null);

      // 2. Unified 240 Hz 6-DOF Rigid-Body Physics across ALL local + Shadow LAN robots simultaneously!
      const localRobotBoards = this.boards.filter(b => !!b.physics);
      const localPhysicsList = localRobotBoards.map(b => b.physics);
      const remotePhysicsList = this.multiplayer ? this.multiplayer.getRemotePhysicsList() : [];
      const allRobotsForSensors = localPhysicsList.concat(remotePhysicsList);
      const inLanArena = !!(this.multiplayer && this.multiplayer.inArena);

      if (!this.simPaused && allRobotsForSensors.length > 0) {
        // Ensure stopped local/remote robots have motors off (still obey 3D gravity & can be pushed/flipped!)
        if (!this.simRunning) {
          for (const b of localRobotBoards) b.physics.stopMotor(2);
        }
        if (this.multiplayer) {
          this.multiplayer.prepareRemoteRobotsForStep();
        }
        global.MaqueenPhysics.stepWorld(
          allRobotsForSensors,
          dt,
          this.trackSurface,
          this.trackSurface.obstacles,
          allRobotsForSensors
        );
      }

      // 2b. Smooth 6-DOF LAN drift & Host collision/flip quaternion alignment
      if (this.multiplayer && inLanArena) {
        this.multiplayer.stepInterpolation(dt);
        this.multiplayer.applyHostLocalAlignment(dt, localRobotBoards);
        this.multiplayer.broadcastCollisionSync(localRobotBoards);
      }

      // 2c. Build 3D render list
      const robotRenderList = [];
      for (const b of localRobotBoards) {
        robotRenderList.push({
          id: b.id,
          accentColor: b.accentColor,
          physics: b.physics,
          mbState: b.runtime.state
        });
      }

      // 2d. Broadcast local robots to other tabs / LAN peers and merge remote robots into 3D scene
      if (this.multiplayer) {
        this.multiplayer.broadcastLocalRobots(localRobotBoards);
        const remoteList = this.multiplayer.getRemoteRenderList();
        for (const r of remoteList) {
          robotRenderList.push(r);
        }
      }

      // 3. Render 3D scene + update trail + telemetry + realistic WebAudio SFX
      const primaryBoard = this.getPrimaryRobotBoard();
      const primaryPhysics = primaryBoard ? primaryBoard.physics : null;
      if (primaryPhysics && this.simRunning && !this.simPaused) {
        this.scene3D.pushTrailPoint(primaryPhysics.x, primaryPhysics.z, primaryPhysics.vForward * 100);
      }

      if (global.MicrobitAudio) {
        let maxMotorNorm = 0;
        let maxImpact = 0;
        let maxLand = 0;
        let anyFlip = false;
        for (const r of allRobotsForSensors) {
          if (!r) continue;
          if (!r.flipped) {
            const wNorm = (Math.abs(r.wheelOmegaL || 0) + Math.abs(r.wheelOmegaR || 0)) / 26;
            if (wNorm > maxMotorNorm) maxMotorNorm = wNorm;
          }
          if (r.lastImpactSpeed > 0.04) {
            if (r.lastImpactSpeed > maxImpact) maxImpact = r.lastImpactSpeed;
            r.lastImpactSpeed = 0;
          }
          if (r.lastLandImpact > 0.35) {
            if (r.lastLandImpact > maxLand) maxLand = r.lastLandImpact;
            r.lastLandImpact = 0;
          }
          if (r.justFlipped) {
            anyFlip = true;
            r.justFlipped = false;
          }
        }
        global.MicrobitAudio.updateMotorSound(this.simRunning && !this.simPaused ? maxMotorNorm : 0);
        if (maxImpact > 0.04) global.MicrobitAudio.playCollision(Math.min(1, maxImpact / 0.25));
        if (maxLand > 0.35) global.MicrobitAudio.playLand(maxLand);
        if (anyFlip) global.MicrobitAudio.playFlip();
      }

      this.scene3D.render(primaryPhysics, robotRenderList);
      this._updateIRZoomCanvas(primaryPhysics);
      this._updateTelemetryUI(primaryPhysics);

      requestAnimationFrame((t) => this._loop(t));
    }
  }

  window.addEventListener('DOMContentLoaded', () => {
    global.maqueenApp = new MaqueenStudioApp();
    // Unlock WebAudio on first user click/keydown so motor & collision SFX play seamlessly
    const unlockAudio = () => {
      if (global.MicrobitAudio && !global.MicrobitAudio.muted) {
        global.MicrobitAudio.ensureContext();
      }
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
    };
    window.addEventListener('pointerdown', unlockAudio);
    window.addEventListener('keydown', unlockAudio);
  });
})(window);
