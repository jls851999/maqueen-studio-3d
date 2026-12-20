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
    constructor(containerEl, onStateChange) {
      this.container = containerEl;
      this.onStateChange = onStateChange;

      this.state = {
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
              <span class="gp-title">Télécommande micro:bit #2</span>
            </div>
            <div class="gp-hw-status" id="gp-hw-status">Clavier actif (ZQSD / Flèches)</div>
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
              <button type="button" class="gp-cbtn gp-cbtn-red" data-btn="C" id="gp-btn-red" title="Bouton Rouge C (P13) — Touche 1">
                <span>C</span><small>P13</small>
              </button>
              <button type="button" class="gp-cbtn gp-cbtn-green" data-btn="D" id="gp-btn-green" title="Bouton Vert D (P14) — Touche 2">
                <span>D</span><small>P14</small>
              </button>
              <button type="button" class="gp-cbtn gp-cbtn-blue" data-btn="E" id="gp-btn-blue" title="Bouton Bleu E (P15) — Touche 3">
                <span>E</span><small>P15</small>
              </button>
              <button type="button" class="gp-cbtn gp-cbtn-yellow" data-btn="F" id="gp-btn-yellow" title="Bouton Jaune F (P16) — Touche 4">
                <span>F</span><small>P16</small>
              </button>
            </div>
          </div>

          <div class="gp-footer-hints">
            <span><strong>Joystick:</strong> Flèches / WASD / ZQSD</span>
            <span><strong>Couleurs:</strong> 1·2·3·4</span>
            <span><strong>L/R/Z:</strong> Q · E · Espace</span>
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
      this.wellEl = this.container.querySelector('#gp-joy-well');
      this.knobEl = this.container.querySelector('#gp-joy-knob');
      this.readoutEl = this.container.querySelector('#gp-joy-readout');
      this.vibIndEl = this.container.querySelector('#gp-vib-ind');
      this.hwStatusEl = this.container.querySelector('#gp-hw-status');
    }

    _setButtonState(code, isDown) {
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
      const prev = this.state[entry.field];
      if (prev === !!isDown) return;
      this.state[entry.field] = !!isDown;

      // Update visual active classes for all matching buttons
      this.container.querySelectorAll(`[data-btn="${code}"]`).forEach(el => {
        el.classList.toggle('is-pressed', !!isDown);
      });

      if (this.onStateChange) {
        this.onStateChange({ type: 'button', code, pin: entry.pin, pressed: !!isDown, state: this.state });
      }
    }

    _setJoystickNorm(nx, ny) {
      // Clamp inside unit circle
      const mag = Math.hypot(nx, ny);
      if (mag > 1) {
        nx /= mag;
        ny /= mag;
      }
      // X: 0 (left) .. 512 .. 1023 (right)
      // Y: 0 (down) .. 512 .. 1023 (up) — matches DFR0536 & Joystick:bit convention!
      this.state.joyX = Math.round(512 + nx * 511);
      this.state.joyY = Math.round(512 + ny * 511);

      const maxPx = 30;
      this.knobEl.style.transform = `translate(${(nx * maxPx).toFixed(1)}px, ${(-ny * maxPx).toFixed(1)}px)`;
      this.readoutEl.textContent = `X:${this.state.joyX} Y:${this.state.joyY}`;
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
     * Called every animation frame: polls Keyboard directional keys & Web Gamepad API (USB/Bluetooth)
     * and updates 5x5 LED matrix + vibration indicator from the linked micro:bit runtime.
     */
    update(mbState) {
      // 1. Poll physical USB/Bluetooth Gamepad via Web Gamepad API
      let hwActive = false;
      if (navigator.getGamepads) {
        const pads = navigator.getGamepads();
        const pad = pads && Array.from(pads).find(p => p && p.connected);
        if (pad) {
          hwActive = true;
          if (this.hwGamepadName !== pad.id) {
            this.hwGamepadName = pad.id;
            this.hwStatusEl.textContent = `Manette USB/BT : ${pad.id.slice(0, 26)}`;
            this.hwStatusEl.classList.add('is-connected');
          }
          if (!this.draggingStick) {
            const ax = Math.abs(pad.axes[0] || 0) > 0.08 ? pad.axes[0] : 0;
            const ay = Math.abs(pad.axes[1] || 0) > 0.08 ? -(pad.axes[1]) : 0;
            this._setJoystickNorm(ax, ay);
          }
          if (pad.buttons.length >= 6) {
            this._setButtonState('C', !!pad.buttons[1]?.pressed); // B/Circle -> Red
            this._setButtonState('D', !!pad.buttons[0]?.pressed); // A/Cross -> Green
            this._setButtonState('E', !!pad.buttons[2]?.pressed); // X/Square -> Blue
            this._setButtonState('F', !!pad.buttons[3]?.pressed); // Y/Triangle -> Yellow
            this._setButtonState('A', !!pad.buttons[4]?.pressed); // L1
            this._setButtonState('B', !!pad.buttons[5]?.pressed); // R1
            if (pad.buttons[10]) this._setButtonState('Z', !!pad.buttons[10].pressed);
          }
        } else if (this.hwGamepadName) {
          this.hwGamepadName = null;
          this.hwStatusEl.textContent = 'Clavier actif (WASD / Flèches)';
          this.hwStatusEl.classList.remove('is-connected');
        }
      }

      // 2. Keyboard directional emulation (if not dragging with mouse and no HW gamepad axis active)
      if (!this.draggingStick && !hwActive) {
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

      // 4. Sync vibration motor + P12 LED feedback
      const vib = !!(mbState && mbState.vibrating);
      this.shellEl.classList.toggle('is-vibrating', vib);
      this.vibIndEl.classList.toggle('is-active', vib);
    }
  }

  global.GamepadConsoleUI = GamepadConsoleUI;
})(window);
