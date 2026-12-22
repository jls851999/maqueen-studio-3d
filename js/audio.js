/**
 * WebAudio Synthesizer for BBC micro:bit V2 / DFRobot Maqueen / Gamepad Buzzer
 */
(function (global) {
  'use strict';

  class MicrobitAudio {
    constructor() {
      this.ctx = null;
      this.muted = false;
      this.volume = 0.25;
      this.activeOscillators = new Map();
    }

    ensureContext() {
      if (this.muted) return null;
      if (!this.ctx) {
        const AudioCtx = global.AudioContext || global.webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    setMuted(m) {
      this.muted = !!m;
      if (this.muted) this.stopAll();
    }

    setVolume(v) {
      this.volume = Math.max(0, Math.min(1, v));
    }

    ringTone(sourceId, freq) {
      this.stopTone(sourceId);
      if (this.muted || !freq || freq <= 20) return;
      const ctx = this.ensureContext();
      if (!ctx) return;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(Math.max(40, Math.min(8000, freq)), ctx.currentTime);

      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.001, this.volume * 0.22), ctx.currentTime + 0.01);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      this.activeOscillators.set(sourceId, { osc, gain });
    }

    playTone(sourceId, freq, durationMs) {
      if (this.muted || !freq || freq <= 20) return;
      const ctx = this.ensureContext();
      if (!ctx) return;

      this.stopTone(sourceId);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(Math.max(40, Math.min(8000, freq)), ctx.currentTime);

      const now = ctx.currentTime;
      const dur = Math.max(0.02, (durationMs || 200) / 1000);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.001, this.volume * 0.22), now + 0.008);
      gain.gain.setValueAtTime(Math.max(0.001, this.volume * 0.22), now + Math.max(0.01, dur - 0.015));
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.01);

      const entry = { osc, gain };
      this.activeOscillators.set(sourceId, entry);
      osc.onended = () => {
        if (this.activeOscillators.get(sourceId) === entry) {
          this.activeOscillators.delete(sourceId);
        }
      };
    }

    stopTone(sourceId) {
      const entry = this.activeOscillators.get(sourceId);
      if (!entry) return;
      try {
        const now = this.ctx ? this.ctx.currentTime : 0;
        entry.gain.gain.cancelScheduledValues(now);
        entry.gain.gain.setValueAtTime(0.0001, now);
        entry.osc.stop(now + 0.01);
      } catch (_) {}
      this.activeOscillators.delete(sourceId);
    }

    stopAll() {
      for (const id of Array.from(this.activeOscillators.keys())) {
        this.stopTone(id);
      }
      this.stopMotorSound();
    }

    /**
     * Subtle realistic N20 geared DC motor whir (pitch & volume follow wheel speed; silent when stopped/muted).
     */
    updateMotorSound(speedNorm) {
      if (this.muted || !speedNorm || speedNorm < 0.04) {
        if (this._motorGain && this.ctx) {
          this._motorGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.04);
        }
        return;
      }
      // Only start after user gesture has unlocked AudioContext
      if (!this.ctx || this.ctx.state !== 'running') return;

      if (!this._motorOsc) {
        const osc = this.ctx.createOscillator();
        const filter = this.ctx.createBiquadFilter();
        const gain = this.ctx.createGain();
        osc.type = 'sawtooth';
        filter.type = 'bandpass';
        filter.frequency.value = 340;
        filter.Q.value = 1.6;
        gain.gain.value = 0.0001;
        osc.connect(filter);
        filter.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start();
        this._motorOsc = osc;
        this._motorFilter = filter;
        this._motorGain = gain;
      }

      const now = this.ctx.currentTime;
      const s = Math.max(0, Math.min(1, speedNorm));
      this._motorOsc.frequency.setTargetAtTime(85 + s * 175, now, 0.035);
      this._motorFilter.frequency.setTargetAtTime(240 + s * 520, now, 0.04);
      this._motorGain.gain.setTargetAtTime(Math.max(0.0001, this.volume * 0.075 * (0.35 + s * 0.65)), now, 0.04);
    }

    stopMotorSound() {
      if (this._motorGain && this.ctx) {
        try { this._motorGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.02); } catch (_) {}
      }
    }

    /**
     * Crisp ABS plastic collision knock/thud (rate-limited so continuous pushing never spams).
     */
    playCollision(intensity = 0.5) {
      if (this.muted) return;
      const nowMs = performance.now();
      if (this._lastColSfxMs && nowMs - this._lastColSfxMs < 115) return;
      this._lastColSfxMs = nowMs;
      const ctx = this.ensureContext();
      if (!ctx || ctx.state !== 'running') return;

      const t = ctx.currentTime;
      const mag = Math.max(0.15, Math.min(1.0, intensity));

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(150 + mag * 90, t);
      osc.frequency.exponentialRampToValueAtTime(48, t + 0.065);

      gain.gain.setValueAtTime(Math.max(0.001, this.volume * 0.38 * mag), t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.075);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.08);
    }

    /**
     * Mechanical tumble sound when a robot flips upside-down.
     */
    playFlip() {
      if (this.muted) return;
      const ctx = this.ensureContext();
      if (!ctx || ctx.state !== 'running') return;

      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(320, t);
      osc.frequency.exponentialRampToValueAtTime(92, t + 0.22);

      gain.gain.setValueAtTime(Math.max(0.001, this.volume * 0.28), t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.25);
    }

    /**
     * Soft landing thump after a bridge/ramp jump.
     */
    playLand(impactSpeed = 0.5) {
      this.playCollision(Math.min(0.8, impactSpeed * 0.55));
    }

    /**
     * Subtle click when placing an object in the 3D Tinkercad editor.
     */
    playClick() {
      if (this.muted) return;
      const ctx = this.ensureContext();
      if (!ctx || ctx.state !== 'running') return;
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(660, t);
      osc.frequency.exponentialRampToValueAtTime(440, t + 0.03);
      gain.gain.setValueAtTime(Math.max(0.001, this.volume * 0.16), t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.035);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.04);
    }
  }

  global.MicrobitAudio = new MicrobitAudio();
})(window);
