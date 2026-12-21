/**
 * Interactive DFRobot micro:GamePad V4.0 (DFR0536) Console UI
 * Features:
 * - Live 5x5 micro:bit LED matrix + clickable A / B buttons
 * - 2-axis spring-return Analog Joystick (X: P1, Y: P2, 0..1023) + Z push switch (P8)
 * - 4 Colored Arcade Buttons: Red (C/P13), Green (D/P14), Blue (E/P15), Yellow (F/P16)
 * - 2 Top Shoulder Triggers: L (A/P5) and R (B/P11)
 * - Vibration motor shake feedback + P12 LED indicator
 * - PC Keyboard shortcuts + Browser Web Gamepad API (USB/Bluetooth controllers)
 */
(function (global) {
  'use strict';

  class GamepadConsoleUI {
    static createEmptyState() {
      return {
        joyX: 512,     // P1: 0 (left) .. 512 (center) .. 1023 (right)
        joyY: 512,     // P2: 0 (down) .. 512 (center) .. 1023 (up)
        btnZ: false,   // P8 (active low)
        btnC: false,   // P13 Red
        btnD: false,   // P14 Green
        btnE: false,   // P15 Blue
        btnF: false,   // P16 Yellow
        btnA: false,   // P5 / Trigger L
        btnB: false,   // P11 / Trigger R
        vibrating: false,
        ledOn: false
      };
    }

    constructor(containerEl, onStateChange, callbacks = {}) {
      this.container = containerEl;
      this.onStateChange = onStateChange;
      this.onAddGamepad = callbacks.onAddGamepad || null;
      this.onSelectGamepad = callbacks.onSelectGamepad || null;

      this.state = GamepadConsoleUI.createEmptyState();
      this.activeBoardId = null;
      this.gamepadBoards = []; // [{ id, name, state, runtime }]

      this.keyboardEnabled = true;
      this.keysDown = new Set();
      this.draggingStick = false;
      this.hwGamepadName = null;
      this.ledCells = [];
      this.btnEls = {};

      this._render();
      this._bindInteractions();
      this._bindKeyboard();
    }

    _render() {
      this.container.innerHTML = `
        <div class="gp-shell" id="gp-shell">
          <div class="gp-header">
            <div class="gp-title-row">
              <span class="gp-badge">DFR0536 V4.0</span>
              <span class="gp-title" id="gp-title-text">Télécommande micro:bit #2</span>
              <button type="button" class="btn-sm gp-add-btn" id="gp-add-btn" title="Ajouter une nouvelle télécommande micro:bit">+ Manette</button>
            </div>
            <div class="gp-board-tabs" id="gp-board-tabs" style="display:none"></div>
            <div class="gp-hw-bar">
              <div class="gp-hw-status" id="gp-hw-status">Clavier actif (ZQSD / Flèches)</div>
              <button type="button" class="btn-sm gp-hw-btn" id="gp-hw-connect-btn" title="Connecter une manette Switch, PS5 ou Xbox (USB ou Bluetooth)">🎮 PS5 / Xbox / Switch</button>
            </div>
            <div class="gp-hw-help" id="gp-hw-help" style="display:none">
              Branchez votre manette <strong>Switch, PS5 ou Xbox</strong> en USB ou Bluetooth, puis <strong>appuyez sur n'importe quel bouton</strong> pour l'activer (sans vibration). Avec 2 manettes branchées, chacune pilote automatiquement sa télécommande !
            </div>
          </div>

          <!-- Top Shoulder Triggers L / R -->
          <div class="gp-shoulders">
            <button type="button" class="gp-trigger" data-btn="A" id="gp-trig-l">
              <span class="gp-trig-label">L</span>
              <span class="gp-trig-pin">A · P5</span>
            </button>
            <div class="gp-vib-indicator" id="gp-vib-ind" title="Vibreur + LED P12">
              <span class="gp-vib-dot"></span>
              <span>P12 VIB</span>
            </div>
            <button type="button" class="gp-trigger" data-btn="B" id="gp-trig-r">
              <span class="gp-trig-label">R</span>
              <span class="gp-trig-pin">B · P11</span>
            </button>
          </div>

          <!-- Center micro:bit Board Preview -->
          <div class="gp-mb-slot">
            <button type="button" class="gp-mb-btn" data-btn="A" id="gp-mb-a" title="Bouton A (P5)">A</button>
            <div class="gp-mb-screen" id="gp-mb-screen" aria-label="Matrice LED micro:bit télécommande"></div>
            <button type="button" class="gp-mb-btn" data-btn="B" id="gp-mb-b" title="Bouton B (P11)">B</button>
          </div>

          <!-- Main Controls: Analog Joystick (left) + 4 Colored Buttons (right) -->
          <div class="gp-deck">
            <div class="gp-joy-zone">
              <div class="gp-joy-well" id="gp-joy-well" title="Glisser le joystick (X: P1, Y: P2)">
                <div class="gp-joy-cross-h"></div>
                <div class="gp-joy-cross-v"></div>
                <div class="gp-joy-knob" id="gp-joy-knob"></div>
              </div>
              <div class="gp-joy-meta">
                <span id="gp-joy-readout">X:512 Y:512</span>
                <button type="button" class="gp-z-btn" data-btn="Z" id="gp-btn-z" title="Clic Joystick Z (P8)">Z · P8</button>
              </div>
            </div>

            <div class="gp-color-diamond">
              <button type="button" class="gp-cbtn gp-cbtn-red" data-btn="C" id="gp-btn-red" title="Bouton Rouge C (P13) — Haut (△/Y/X) · Touche 1">
                <span>C</span><small>P13</small>
              </button>
              <button type="button" class="gp-cbtn gp-cbtn-green" data-btn="D" id="gp-btn-green" title="Bouton Vert D (P14) — Droite (○/B/A) · Touche 2">
                <span>D</span><small>P14</small>
              </button>
              <button type="button" class="gp-cbtn gp-cbtn-blue" data-btn="E" id="gp-btn-blue" title="Bouton Bleu E (P15) — Bas (✕/A/B) · Touche 3">
                <span>E</span><small>P15</small>
              </button>
              <button type="button" class="gp-cbtn gp-cbtn-yellow" data-btn="F" id="gp-btn-yellow" title="Bouton Jaune F (P16) — Gauche (□/X/Y) · Touche 4">
                <span>F</span><small>P16</small>
              </button>
            </div>
          </div>

          <div class="gp-footer-hints">
            <span><strong>Joystick :</strong> Stick G · Flèches / ZQSD</span>
            <span><strong>4 Boutons :</strong> △○✕□ / YBAX · 1·2·3·4</span>
            <span><strong>Gâchettes / Z :</strong> L1/L2 · R1/R2 · L3</span>
          </div>
        </div>
      `;

      // Build 5x5 LED grid
      const screen = this.container.querySelector('#gp-mb-screen');
      this.ledCells = [];
      for (let i = 0; i < 25; i++) {
        const cell = document.createElement('div');
        cell.className = 'gp-led-dot';
        screen.appendChild(cell);
        this.ledCells.push(cell);
      }

      this.shellEl = this.container.querySelector('#gp-shell');
      this.titleEl = this.container.querySelector('#gp-title-text');
      this.boardTabsEl = this.container.querySelector('#gp-board-tabs');
      this.addBtnEl = this.container.querySelector('#gp-add-btn');
      this.wellEl = this.container.querySelector('#gp-joy-well');
      this.knobEl = this.container.querySelector('#gp-joy-knob');
      this.readoutEl = this.container.querySelector('#gp-joy-readout');
      this.vibIndEl = this.container.querySelector('#gp-vib-ind');
      this.hwStatusEl = this.container.querySelector('#gp-hw-status');
      this.hwConnectBtn = this.container.querySelector('#gp-hw-connect-btn');
      this.hwHelpEl = this.container.querySelector('#gp-hw-help');
      this.hwEnabled = true;

      if (this.addBtnEl) {
        this.addBtnEl.addEventListener('click', () => {
          if (this.onAddGamepad) this.onAddGamepad();
        });
      }
    }

    setGamepadBoards(boards, activeId) {
      this.gamepadBoards = boards || [];
      if (!this.gamepadBoards.length) {
        this.activeBoardId = null;
        this.state = GamepadConsoleUI.createEmptyState();
        if (this.titleEl) this.titleEl.textContent = 'Aucune télécommande';
        if (this.boardTabsEl) this.boardTabsEl.style.display = 'none';
        return;
      }

      const found = this.gamepadBoards.find(b => b.id === activeId) || this.gamepadBoards[0];
      this.activeBoardId = found.id;
      this.state = found.gamepadState;
      if (this.titleEl) this.titleEl.textContent = found.name;

      // Render selector tabs when there are 2+ gamepads
      if (this.boardTabsEl) {
        if (this.gamepadBoards.length > 1) {
          this.boardTabsEl.style.display = 'flex';
          this.boardTabsEl.innerHTML = '';
          this.gamepadBoards.forEach((b, idx) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'gp-btab' + (b.id === this.activeBoardId ? ' is-active' : '');
            btn.textContent = `🎮 ${b.name} (P${idx + 1})`;
            btn.addEventListener('click', () => {
              this.setGamepadBoards(this.gamepadBoards, b.id);
              if (this.onSelectGamepad) this.onSelectGamepad(b.id);
            });
            this.boardTabsEl.appendChild(btn);
          });
        } else {
          this.boardTabsEl.style.display = 'none';
        }
      }

      // Refresh visual knob & buttons for the newly selected gamepad
      this._syncVisualFromState(this.state);
    }

    _syncVisualFromState(st) {
      if (!st) return;
      const nx = (st.joyX - 512) / 511;
      const ny = (st.joyY - 512) / 511;
      const maxPx = 30;
      if (this.knobEl) this.knobEl.style.transform = `translate(${(nx * maxPx).toFixed(1)}px, ${(-ny * maxPx).toFixed(1)}px)`;
      if (this.readoutEl) this.readoutEl.textContent = `X:${st.joyX} Y:${st.joyY}`;
      const map = { A: 'btnA', B: 'btnB', Z: 'btnZ', C: 'btnC', D: 'btnD', E: 'btnE', F: 'btnF' };
      for (const [code, field] of Object.entries(map)) {
        this.container.querySelectorAll(`[data-btn="${code}"]`).forEach(el => {
          el.classList.toggle('is-pressed', !!st[field]);
        });
      }
    }

    _setButtonState(code, isDown, targetBoard = null) {
      const map = {
        A: { field: 'btnA', pin: 5 },
        B: { field: 'btnB', pin: 11 },
        Z: { field: 'btnZ', pin: 8 },
        C: { field: 'btnC', pin: 13 },
        D: { field: 'btnD', pin: 14 },
        E: { field: 'btnE', pin: 15 },
        F: { field: 'btnF', pin: 16 }
      };
      const entry = map[code];
      if (!entry) return;
      const st = targetBoard ? targetBoard.gamepadState : this.state;
      const boardId = targetBoard ? targetBoard.id : this.activeBoardId;
      const prev = st[entry.field];
      if (prev === !!isDown) return;
      st[entry.field] = !!isDown;

      // Update visual active classes if this is the currently displayed gamepad
      if (!targetBoard || targetBoard.id === this.activeBoardId) {
        this.container.querySelectorAll(`[data-btn="${code}"]`).forEach(el => {
          el.classList.toggle('is-pressed', !!isDown);
        });
      }

      if (this.onStateChange) {
        this.onStateChange({ type: 'button', boardId, code, pin: entry.pin, pressed: !!isDown, state: st });
      }
    }

    _setJoystickNorm(nx, ny, targetBoard = null) {
      // Clamp inside unit circle
      const mag = Math.hypot(nx, ny);
      if (mag > 1) {
        nx /= mag;
        ny /= mag;
      }
      const st = targetBoard ? targetBoard.gamepadState : this.state;
      // X: 0 (left) .. 512 .. 1023 (right)
      // Y: 0 (down) .. 512 .. 1023 (up) — matches DFR0536 & Joystick:bit convention!
      st.joyX = Math.round(512 + nx * 511);
      st.joyY = Math.round(512 + ny * 511);

      if (!targetBoard || targetBoard.id === this.activeBoardId) {
        const maxPx = 30;
        this.knobEl.style.transform = `translate(${(nx * maxPx).toFixed(1)}px, ${(-ny * maxPx).toFixed(1)}px)`;
        this.readoutEl.textContent = `X:${st.joyX} Y:${st.joyY}`;
      }
    }

    _bindInteractions() {
      // Buttons (pointerdown / pointerup / pointerleave) with 75ms min press latch so fast clicks are always caught by forever loops
      this.container.querySelectorAll('[data-btn]').forEach(btn => {
        const code = btn.getAttribute('data-btn');
        let pressTime = 0;
        let releaseTimer = null;
        btn.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          if (releaseTimer) { clearTimeout(releaseTimer); releaseTimer = null; }
          pressTime = performance.now();
          btn.setPointerCapture(e.pointerId);
          this._setButtonState(code, true);
        });
        const release = (e) => {
          if (btn.hasPointerCapture && btn.hasPointerCapture(e.pointerId)) {
            btn.releasePointerCapture(e.pointerId);
          }
          const elapsed = performance.now() - pressTime;
          if (elapsed < 75) {
            releaseTimer = setTimeout(() => {
              releaseTimer = null;
              this._setButtonState(code, false);
            }, 75 - elapsed);
          } else {
            this._setButtonState(code, false);
          }
        };
        btn.addEventListener('pointerup', release);
        btn.addEventListener('pointercancel', release);
      });

      // Analog Joystick drag with smooth spring return
      const updateFromEvent = (e) => {
        const rect = this.wellEl.getBoundingClientRect();
        const cx = rect.left + rect.width * 0.5;
        const cy = rect.top + rect.height * 0.5;
        const r = rect.width * 0.36;
        const nx = (e.clientX - cx) / r;
        const ny = -(e.clientY - cy) / r; // up is positive Y
        this._setJoystickNorm(nx, ny);
      };

      this.wellEl.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.draggingStick = true;
        this.knobEl.classList.add('is-grabbed');
        this.wellEl.setPointerCapture(e.pointerId);
        updateFromEvent(e);
      });
      this.wellEl.addEventListener('pointermove', (e) => {
        if (!this.draggingStick) return;
        updateFromEvent(e);
      });
      const releaseStick = (e) => {
        if (!this.draggingStick) return;
        this.draggingStick = false;
        this.knobEl.classList.remove('is-grabbed');
        if (this.wellEl.hasPointerCapture && this.wellEl.hasPointerCapture(e.pointerId)) {
          this.wellEl.releasePointerCapture(e.pointerId);
        }
        this._setJoystickNorm(0, 0);
      };
      this.wellEl.addEventListener('pointerup', releaseStick);
      this.wellEl.addEventListener('pointercancel', releaseStick);

      // Hardware Gamepad (Switch / PS5 / Xbox) connect & toggle button
      if (this.hwConnectBtn) {
        this.hwConnectBtn.addEventListener('click', () => {
          const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(p => p && p.connected) : [];
          if (pads.length > 0) {
            this.hwEnabled = !this.hwEnabled;
            this.hwHelpEl.style.display = 'none';
            if (!this.hwEnabled) {
              for (const c of ['A', 'B', 'C', 'D', 'E', 'F', 'Z']) this._setButtonState(c, false);
              if (!this.draggingStick) this._setJoystickNorm(0, 0);
              this.hwStatusEl.textContent = 'Manette en pause (Clavier actif)';
              this.hwStatusEl.classList.remove('is-connected');
              this.hwConnectBtn.textContent = '🎮 Réactiver manette';
              this.hwConnectBtn.classList.remove('btn-active');
            } else {
              this.hwGamepadName = null; // force status refresh on next frame
            }
          } else {
            const open = this.hwHelpEl.style.display !== 'none';
            this.hwHelpEl.style.display = open ? 'none' : 'block';
          }
        });
      }

      window.addEventListener('gamepadconnected', () => {
        this.hwEnabled = true;
        this.hwGamepadName = null;
        if (this.hwHelpEl) this.hwHelpEl.style.display = 'none';
      });
      window.addEventListener('gamepaddisconnected', () => {
        this.hwGamepadName = null;
        for (const c of ['A', 'B', 'C', 'D', 'E', 'F', 'Z']) this._setButtonState(c, false);
        if (!this.draggingStick) this._setJoystickNorm(0, 0);
        this.hwStatusEl.textContent = 'Clavier actif (ZQSD / Flèches)';
        this.hwStatusEl.classList.remove('is-connected');
        if (this.hwConnectBtn) {
          this.hwConnectBtn.textContent = '🎮 PS5 / Xbox / Switch';
          this.hwConnectBtn.classList.remove('btn-active');
        }
      });
    }

    _detectControllerLabel(id) {
      const s = String(id || '').toLowerCase();
      if (/xbox|045e|xinput/.test(s)) return 'Manette Xbox';
      if (/pro controller|joy-con|nintendo|057e|switch/.test(s)) return 'Manette Switch';
      if (/dualsense|054c|playstation|ps5|ps4|wireless controller/.test(s)) return 'Manette PS5 / PS';
      return 'Manette USB/BT';
    }

    _bindKeyboard() {
      const isEditableFocused = () => {
        const ae = document.activeElement;
        if (!ae) return false;
        const tag = ae.tagName;
        return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || ae.isContentEditable;
      };

      const keyToBtn = {
        'Digit1': 'C', // Red
        'Digit2': 'D', // Green
        'Digit3': 'E', // Blue
        'Digit4': 'F', // Yellow
        'KeyQ': 'A',   // Trigger L
        'KeyE': 'B',   // Trigger R
        'Space': 'Z'   // Stick Z
      };

      window.addEventListener('keydown', (e) => {
        if (!this.keyboardEnabled || isEditableFocused()) return;
        const code = e.code;
        if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
          // Only prevent page scroll if simulator focused
          if (e.target === document.body || this.container.contains(e.target)) {
            e.preventDefault();
          }
        }
        this.keysDown.add(code);
        if (keyToBtn[code]) this._setButtonState(keyToBtn[code], true);
      });

      window.addEventListener('keyup', (e) => {
        const code = e.code;
        this.keysDown.delete(code);
        if (keyToBtn[code]) this._setButtonState(keyToBtn[code], false);
      });

      window.addEventListener('blur', () => {
        this.keysDown.clear();
        for (const c of ['A', 'B', 'C', 'D', 'E', 'F', 'Z']) this._setButtonState(c, false);
        if (!this.draggingStick) this._setJoystickNorm(0, 0);
      });
    }

    /**
     * Called every animation frame: polls Keyboard directional keys & Web Gamepad API (Switch / PS5 / Xbox)
     * without any rumble/vibration, and updates 5x5 LED matrix from the linked micro:bit runtime.
     */
    update(mbState) {
      // 1. Poll ALL connected physical USB/Bluetooth Gamepads (Switch / PS5 / Xbox) — NO rumble
      // Controller #1 -> Gamepad board #1, Controller #2 -> Gamepad board #2, etc.
      let hwActiveForDisplayed = false;
      if (this.hwEnabled && navigator.getGamepads) {
        const rawPads = navigator.getGamepads();
        const connectedPads = rawPads ? Array.from(rawPads).filter(p => p && p.connected) : [];
        if (connectedPads.length > 0) {
          const summary = connectedPads.map(p => this._detectControllerLabel(p.id)).join(' + ');
          if (this.hwGamepadName !== summary) {
            this.hwGamepadName = summary;
            this.hwStatusEl.textContent = `● ${summary}`;
            this.hwStatusEl.classList.add('is-connected');
            if (this.hwHelpEl) this.hwHelpEl.style.display = 'none';
            if (this.hwConnectBtn) {
              this.hwConnectBtn.textContent = connectedPads.length > 1 ? `✓ ${connectedPads.length} manettes` : `✓ ${summary}`;
              this.hwConnectBtn.classList.add('btn-active');
            }
          }

          const deadzone = 0.09;
          const shapeAxis = (v) => {
            const av = Math.abs(v || 0);
            if (av <= deadzone) return 0;
            return Math.sign(v) * Math.min(1, (av - deadzone) / (1 - deadzone));
          };

          const targets = this.gamepadBoards.length > 0 ? this.gamepadBoards : [null];
          const count = Math.min(connectedPads.length, targets.length);
          for (let k = 0; k < count; k++) {
            const pad = connectedPads[k];
            const targetBoard = targets[k];
            const isDisplayed = !targetBoard || targetBoard.id === this.activeBoardId;
            if (isDisplayed) hwActiveForDisplayed = true;

            if (!isDisplayed || !this.draggingStick) {
              let ax = shapeAxis(pad.axes[0]);
              let ay = shapeAxis(-(pad.axes[1] || 0));
              if (ax === 0 && ay === 0 && pad.buttons.length >= 16) {
                if (pad.buttons[14]?.pressed) ax -= 1;
                if (pad.buttons[15]?.pressed) ax += 1;
                if (pad.buttons[12]?.pressed) ay += 1;
                if (pad.buttons[13]?.pressed) ay -= 1;
              }
              this._setJoystickNorm(ax, ay, targetBoard);
            }

            if (pad.buttons.length >= 6) {
              this._setButtonState('C', !!pad.buttons[3]?.pressed, targetBoard);
              this._setButtonState('D', !!pad.buttons[1]?.pressed, targetBoard);
              this._setButtonState('E', !!pad.buttons[0]?.pressed, targetBoard);
              this._setButtonState('F', !!pad.buttons[2]?.pressed, targetBoard);
              const trigL = !!pad.buttons[4]?.pressed || !!pad.buttons[6]?.pressed || (pad.buttons[6]?.value > 0.25);
              const trigR = !!pad.buttons[5]?.pressed || !!pad.buttons[7]?.pressed || (pad.buttons[7]?.value > 0.25);
              this._setButtonState('A', trigL, targetBoard);
              this._setButtonState('B', trigR, targetBoard);
              if (pad.buttons[10]) this._setButtonState('Z', !!pad.buttons[10].pressed, targetBoard);
            }
          }
        } else if (this.hwGamepadName) {
          this.hwGamepadName = null;
          for (const c of ['A', 'B', 'C', 'D', 'E', 'F', 'Z']) this._setButtonState(c, false);
          this.hwStatusEl.textContent = 'Clavier actif (ZQSD / Flèches)';
          this.hwStatusEl.classList.remove('is-connected');
          if (this.hwConnectBtn) {
            this.hwConnectBtn.textContent = '🎮 PS5 / Xbox / Switch';
            this.hwConnectBtn.classList.remove('btn-active');
          }
        }
      }

      // 2. Keyboard directional emulation (if not dragging with mouse and no HW gamepad active for displayed board)
      if (!this.draggingStick && !hwActiveForDisplayed) {
        let kx = 0, ky = 0;
        if (this.keysDown.has('ArrowLeft') || this.keysDown.has('KeyA')) kx -= 1;
        if (this.keysDown.has('ArrowRight') || this.keysDown.has('KeyD')) kx += 1;
        if (this.keysDown.has('ArrowUp') || this.keysDown.has('KeyW')) ky += 1;
        if (this.keysDown.has('ArrowDown') || this.keysDown.has('KeyS')) ky -= 1;
        if (kx !== 0 || ky !== 0 || this.state.joyX !== 512 || this.state.joyY !== 512) {
          this._setJoystickNorm(kx, ky);
        }
      }

      // 3. Sync 5x5 micro:bit LED matrix
      if (mbState && mbState.leds) {
        for (let i = 0; i < 25; i++) {
          const b = mbState.leds[i] / 255;
          const cell = this.ledCells[i];
          if (b > 0.05) {
            cell.classList.add('is-on');
            cell.style.opacity = String(0.35 + b * 0.65);
          } else {
            cell.classList.remove('is-on');
            cell.style.opacity = '1';
          }
        }
      }

      // 4. Sync visual P12 LED indicator (no physical controller vibration)
      const vib = !!(mbState && mbState.vibrating);
      this.shellEl.classList.toggle('is-vibrating', vib);
      this.vibIndEl.classList.toggle('is-active', vib);
    }
  }

  global.GamepadConsoleUI = GamepadConsoleUI;
})(window);
