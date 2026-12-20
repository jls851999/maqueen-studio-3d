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
    }
  }

  global.MicrobitAudio = new MicrobitAudio();
})(window);
