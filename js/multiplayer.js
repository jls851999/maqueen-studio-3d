/**
 * Maqueen Studio 3D — Local & LAN Multiplayer Arena
 * Supports:
 * 1. Instant same-browser multi-tab Arena & Radio sync via BroadcastChannel
 * 2. Direct peer-to-peer LAN (same Wi-Fi / 2 devices) via serverless WebRTC DataChannel
 * Shares live 3D robot poses (for robot-to-robot combat & collisions) and micro:bit Radio packets.
 */
(function (global) {
  'use strict';

  class MultiplayerArena {
    constructor(callbacks = {}) {
      this.peerId = 'p_' + Math.random().toString(36).slice(2, 9);
      this.roomName = 'ARENE-1';
      this.connected = false;
      this.channel = null;

      // WebRTC P2P LAN state
      this.pc = null;
      this.dc = null;
      this.lanConnected = false;

      // Remote peers' robots: key `${peerId}:${boardId}` -> { id, peerId, name, accentColor, physics, mbState, lastSeen }
      this.remoteRobots = new Map();
      this.peers = new Map(); // peerId -> { lastSeen, label }

      this.onRemoteRadio = callbacks.onRemoteRadio || null;
      this.onStatusChange = callbacks.onStatusChange || null;
      this.onRemoteRobotRemoved = callbacks.onRemoteRobotRemoved || null;

      this._lastBroadcastMs = 0;
      this._pruneTimer = setInterval(() => this._pruneStalePeers(), 1500);
    }

    joinRoom(roomName) {
      this.leaveRoom();
      const clean = String(roomName || 'ARENE-1').trim().toUpperCase().slice(0, 24) || 'ARENE-1';
      this.roomName = clean;
      if (typeof BroadcastChannel !== 'undefined') {
        this.channel = new BroadcastChannel(`maqueen-studio-3d:${clean}`);
        this.channel.onmessage = (ev) => this._handleIncoming(ev.data);
        this.connected = true;
        this._send({ type: 'hello', peerId: this.peerId, room: clean });
      }
      this._notifyStatus();
      return this.connected;
    }

    leaveRoom() {
      if (this.channel) {
        try { this._send({ type: 'bye', peerId: this.peerId }); } catch (_) {}
        try { this.channel.close(); } catch (_) {}
        this.channel = null;
      }
      this.connected = false;
      this.disconnectLan();
      for (const [key] of this.remoteRobots.entries()) {
        this.remoteRobots.delete(key);
        if (this.onRemoteRobotRemoved) this.onRemoteRobotRemoved(key);
      }
      this.peers.clear();
      this._notifyStatus();
    }

    disconnectLan() {
      if (this.dc) {
        try { this.dc.close(); } catch (_) {}
        this.dc = null;
      }
      if (this.pc) {
        try { this.pc.close(); } catch (_) {}
        this.pc = null;
      }
      this.lanConnected = false;
      this._notifyStatus();
    }

    _send(payload) {
      if (this.channel) {
        try { this.channel.postMessage(payload); } catch (_) {}
      }
      if (this.dc && this.dc.readyState === 'open') {
        try { this.dc.send(JSON.stringify(payload)); } catch (_) {}
      }
    }

    /**
     * Broadcast local robots' 3D poses at ~30 Hz for smooth remote rendering & combat collisions.
     */
    broadcastLocalRobots(robotBoards) {
      if (!this.connected && !this.lanConnected) return;
      const now = performance.now();
      if (now - this._lastBroadcastMs < 33) return;
      this._lastBroadcastMs = now;

      const list = [];
      for (const b of robotBoards) {
        if (!b.physics) continue;
        const p = b.physics;
        list.push({
          boardId: b.id,
          name: b.name,
          accentColor: b.accentColor,
          x: Math.round(p.x * 10000) / 10000,
          z: Math.round(p.z * 10000) / 10000,
          theta: Math.round(p.theta * 1000) / 1000,
          vx: Math.round(p.vx * 1000) / 1000,
          vz: Math.round(p.vz * 1000) / 1000,
          pitch: Math.round((p.pitch || 0) * 1000) / 1000,
          roll: Math.round((p.roll || 0) * 1000) / 1000,
          wheelAngleL: Math.round(p.wheelAngleL * 100) / 100,
          wheelAngleR: Math.round(p.wheelAngleR * 100) / 100,
          mass: p.params.mass,
          ledLeft: p.ledLeft,
          ledRight: p.ledRight,
          irLeft: p.irLeft,
          irRight: p.irRight,
          neopixels: p.neopixels,
          servo1: p.servo1,
          servo2: p.servo2,
          leds: b.runtime && b.runtime.state ? Array.from(b.runtime.state.leds) : null
        });
      }

      this._send({
        type: 'robots',
        peerId: this.peerId,
        robots: list
      });
    }

    /**
     * Forward a local micro:bit radio packet to other tabs / LAN peers.
     */
    broadcastRadioPacket(sender, packet) {
      if (!this.connected && !this.lanConnected) return;
      this._send({
        type: 'radio',
        peerId: this.peerId,
        fromName: sender.name,
        group: sender.radioGroup,
        power: sender.radioPower,
        packet
      });
    }

    _handleIncoming(msg) {
      if (!msg || typeof msg !== 'object') return;
      if (msg.peerId === this.peerId) return;

      const now = performance.now();
      if (msg.type === 'hello') {
        this.peers.set(msg.peerId, { lastSeen: now });
        this._notifyStatus();
        return;
      }

      if (msg.type === 'bye') {
        this.peers.delete(msg.peerId);
        for (const [key, r] of this.remoteRobots.entries()) {
          if (r.peerId === msg.peerId) {
            this.remoteRobots.delete(key);
            if (this.onRemoteRobotRemoved) this.onRemoteRobotRemoved(key);
          }
        }
        this._notifyStatus();
        return;
      }

      if (msg.type === 'robots' && Array.isArray(msg.robots)) {
        const wasNew = !this.peers.has(msg.peerId);
        this.peers.set(msg.peerId, { lastSeen: now });

        const activeKeys = new Set();
        for (const r of msg.robots) {
          const key = `net_${msg.peerId}_${r.boardId}`;
          activeKeys.add(key);
          const existing = this.remoteRobots.get(key);
          const physLike = existing ? existing.physics : {
            x: r.x, z: r.z, theta: r.theta, vx: r.vx, vz: r.vz,
            pitch: r.pitch || 0, roll: r.roll || 0,
            wheelAngleL: r.wheelAngleL || 0, wheelAngleR: r.wheelAngleR || 0,
            mass: r.mass || 0.1275,
            ledLeft: !!r.ledLeft, ledRight: !!r.ledRight,
            irLeft: r.irLeft ?? 1, irRight: r.irRight ?? 1,
            neopixels: r.neopixels || [0, 0, 0, 0],
            servo1: r.servo1 ?? 90, servo2: r.servo2 ?? 90,
            ultrasonicCm: 500, ultrasonicHitPoint: null
          };
          Object.assign(physLike, {
            x: r.x, z: r.z, theta: r.theta, vx: r.vx, vz: r.vz,
            pitch: r.pitch || 0, roll: r.roll || 0,
            wheelAngleL: r.wheelAngleL || 0, wheelAngleR: r.wheelAngleR || 0,
            mass: r.mass || 0.1275,
            ledLeft: !!r.ledLeft, ledRight: !!r.ledRight,
            irLeft: r.irLeft ?? 1, irRight: r.irRight ?? 1,
            neopixels: r.neopixels || [0, 0, 0, 0],
            servo1: r.servo1 ?? 90, servo2: r.servo2 ?? 90
          });
          const mbState = { leds: r.leds ? new Uint8Array(r.leds) : new Uint8Array(25) };
          this.remoteRobots.set(key, {
            id: key,
            peerId: msg.peerId,
            name: r.name || 'Robot distant',
            accentColor: r.accentColor || 0xec4899,
            physics: physLike,
            mbState,
            lastSeen: now
          });
        }

        // Remove robots that disappeared from this peer
        for (const [key, r] of this.remoteRobots.entries()) {
          if (r.peerId === msg.peerId && !activeKeys.has(key)) {
            this.remoteRobots.delete(key);
            if (this.onRemoteRobotRemoved) this.onRemoteRobotRemoved(key);
          }
        }
        if (wasNew) this._notifyStatus();
        return;
      }

      if (msg.type === 'radio' && msg.packet && this.onRemoteRadio) {
        this.peers.set(msg.peerId, { lastSeen: now });
        this.onRemoteRadio(msg);
      }
    }

    _pruneStalePeers() {
      const now = performance.now();
      let changed = false;
      for (const [pid, info] of this.peers.entries()) {
        if (now - info.lastSeen > 4500) {
          this.peers.delete(pid);
          changed = true;
          for (const [key, r] of this.remoteRobots.entries()) {
            if (r.peerId === pid) {
              this.remoteRobots.delete(key);
              if (this.onRemoteRobotRemoved) this.onRemoteRobotRemoved(key);
            }
          }
        }
      }
      if (changed) this._notifyStatus();
    }

    getRemoteRenderList() {
      return Array.from(this.remoteRobots.values());
    }

    getRemotePhysicsList() {
      return Array.from(this.remoteRobots.values()).map(r => r.physics);
    }

    // =========================================================================
    // Serverless WebRTC P2P LAN (2 PCs / tablets on the same Wi-Fi!)
    // =========================================================================
    _createPeerConnection() {
      this.disconnectLan();
      const pc = new RTCPeerConnection({
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }]
      });
      this.pc = pc;
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          this.lanConnected = false;
          this._notifyStatus();
        }
      };
      return pc;
    }

    _attachDataChannel(dc) {
      this.dc = dc;
      dc.onopen = () => {
        this.lanConnected = true;
        this._send({ type: 'hello', peerId: this.peerId, room: this.roomName });
        this._notifyStatus();
      };
      dc.onclose = () => {
        this.lanConnected = false;
        this._notifyStatus();
      };
      dc.onmessage = (ev) => {
        try {
          this._handleIncoming(JSON.parse(ev.data));
        } catch (_) {}
      };
    }

    _waitIceGathering(pc, timeoutMs = 2200) {
      return new Promise((resolve) => {
        if (pc.iceGatheringState === 'complete') return resolve();
        const done = () => {
          clearTimeout(timer);
          pc.removeEventListener('icegatheringstatechange', onState);
          resolve();
        };
        const onState = () => { if (pc.iceGatheringState === 'complete') done(); };
        const timer = setTimeout(done, timeoutMs);
        pc.addEventListener('icegatheringstatechange', onState);
      });
    }

    async createLanOffer() {
      const pc = this._createPeerConnection();
      const dc = pc.createDataChannel('maqueen-arena', { ordered: false, maxRetransmits: 0 });
      this._attachDataChannel(dc);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await this._waitIceGathering(pc);
      return btoa(unescape(encodeURIComponent(JSON.stringify(pc.localDescription))));
    }

    async acceptLanOffer(offerCode) {
      const desc = JSON.parse(decodeURIComponent(escape(atob(String(offerCode || '').trim()))));
      const pc = this._createPeerConnection();
      pc.ondatachannel = (ev) => this._attachDataChannel(ev.channel);
      await pc.setRemoteDescription(desc);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await this._waitIceGathering(pc);
      return btoa(unescape(encodeURIComponent(JSON.stringify(pc.localDescription))));
    }

    async acceptLanAnswer(answerCode) {
      if (!this.pc) throw new Error('Aucune invitation LAN en attente.');
      const desc = JSON.parse(decodeURIComponent(escape(atob(String(answerCode || '').trim()))));
      await this.pc.setRemoteDescription(desc);
    }

    getStatus() {
      return {
        room: this.roomName,
        connected: this.connected,
        lanConnected: this.lanConnected,
        peerCount: this.peers.size,
        remoteRobotCount: this.remoteRobots.size
      };
    }

    _notifyStatus() {
      if (this.onStatusChange) this.onStatusChange(this.getStatus());
    }
  }

  global.MultiplayerArena = MultiplayerArena;
})(window);
