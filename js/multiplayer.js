/**
 * Maqueen Studio 3D — Automatic Local Network (LAN) & Multi-Tab Arena
 *
 * Architecture:
 * 1. Automatic Same-Network Discovery:
 *    - Detects other PCs on the same Wi-Fi/LAN by hashing the shared public IP
 *      (never transmitting the raw IP) + connecting to a lightweight MQTT-over-WSS
 *      signaling/relay broker (zero server setup, works on GitHub Pages HTTPS).
 *    - Simultaneously uses BroadcastChannel for 0 ms same-PC / multi-tab discovery.
 *    - Emits onStatusChange whenever another PC/tab is detected so the UI can show
 *      the "Rejoindre le réseau local" button automatically.
 *
 * 2. Real-Time Synchronized LAN Arena:
 *    - Each player programs their own micro:bit(s) & uses their own Gamepad privately.
 *    - Only when a player joins the LAN Arena (`inArena = true`) are their robot(s)
 *      and micro:bit Radio packets synchronized with other joined players.
 *    - Remote robots are smoothly interpolated at 60 FPS (with dead-reckoning) for
 *      fluid robot-to-robot combat, collisions, and ultrasonic detection.
 */
(function (global) {
  'use strict';

  const BROKER_URLS = [
    'wss://broker.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt'
  ];

  const PLAYER_COLORS = [
    0x10b981, // Emerald
    0xec4899, // Pink
    0x3b82f6, // Blue
    0xf59e0b, // Amber
    0x8b5cf6, // Violet
    0xef4444  // Red
  ];

  /**
   * Minimal zero-dependency MQTT 3.1.1 client over native browser WebSocket (QoS 0).
   */
  class MiniMqttClient {
    constructor(urls, onMessage, onStateChange) {
      this.urls = urls;
      this.urlIdx = 0;
      this.onMessage = onMessage;
      this.onStateChange = onStateChange;
      this.ws = null;
      this.connected = false;
      this.closed = false;
      this.subscriptions = new Set();
      this._pktId = 1;
      this._pingTimer = null;
      this._reconnectTimer = null;
      this._enc = new TextEncoder();
      this._dec = new TextDecoder();
    }

    connect() {
      if (this.closed) return;
      this._cleanupSocket();
      const url = this.urls[this.urlIdx % this.urls.length];
      let ws;
      try {
        ws = new WebSocket(url, 'mqtt');
      } catch (_) {
        this._scheduleReconnect();
        return;
      }
      ws.binaryType = 'arraybuffer';
      this.ws = ws;

      const connectTimeout = setTimeout(() => {
        if (!this.connected && this.ws === ws) {
          try { ws.close(); } catch (_) {}
        }
      }, 6000);

      ws.onopen = () => {
        if (this.ws !== ws) return;
        const clientId = 'mq3d_' + Math.random().toString(36).slice(2, 10);
        this._sendConnect(clientId);
      };

      ws.onmessage = (ev) => {
        if (this.ws !== ws) return;
        const buf = new Uint8Array(ev.data);
        this._parsePackets(buf, connectTimeout);
      };

      ws.onerror = () => {};

      ws.onclose = () => {
        clearTimeout(connectTimeout);
        if (this.ws !== ws) return;
        const wasConnected = this.connected;
        this.connected = false;
        this._stopPing();
        if (wasConnected && this.onStateChange) this.onStateChange(false);
        if (!this.closed) {
          this.urlIdx = (this.urlIdx + 1) % this.urls.length;
          this._scheduleReconnect();
        }
      };
    }

    _cleanupSocket() {
      this._stopPing();
      clearTimeout(this._reconnectTimer);
      if (this.ws) {
        const old = this.ws;
        this.ws = null;
        try { old.onclose = null; old.onmessage = null; old.close(); } catch (_) {}
      }
      this.connected = false;
    }

    _scheduleReconnect() {
      if (this.closed) return;
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = setTimeout(() => this.connect(), 3000);
    }

    _stopPing() {
      if (this._pingTimer) {
        clearInterval(this._pingTimer);
        this._pingTimer = null;
      }
    }

    _encodeVarInt(n) {
      const out = [];
      do {
        let byte = n % 128;
        n = Math.floor(n / 128);
        if (n > 0) byte |= 0x80;
        out.push(byte);
      } while (n > 0);
      return out;
    }

    _encodeStr(str) {
      const bytes = this._enc.encode(str);
      const out = new Uint8Array(2 + bytes.length);
      out[0] = (bytes.length >> 8) & 0xff;
      out[1] = bytes.length & 0xff;
      out.set(bytes, 2);
      return out;
    }

    _sendConnect(clientId) {
      // Protocol name "MQTT", level 4 (3.1.1), flags 0x02 (CleanSession), keepAlive 45s
      const varHdr = new Uint8Array([0, 4, 77, 81, 84, 84, 4, 0x02, 0, 45]);
      const cid = this._encodeStr(clientId);
      const rem = this._encodeVarInt(varHdr.length + cid.length);
      const pkt = new Uint8Array(1 + rem.length + varHdr.length + cid.length);
      let o = 0;
      pkt[o++] = 0x10; // CONNECT
      pkt.set(rem, o); o += rem.length;
      pkt.set(varHdr, o); o += varHdr.length;
      pkt.set(cid, o);
      this._sendRaw(pkt);
    }

    subscribe(topic) {
      this.subscriptions.add(topic);
      if (this.connected) this._sendSubscribe(topic);
    }

    unsubscribe(topic) {
      this.subscriptions.delete(topic);
      if (!this.connected) return;
      const pid = (this._pktId = (this._pktId % 65534) + 1);
      const tBytes = this._encodeStr(topic);
      const rem = this._encodeVarInt(2 + tBytes.length);
      const pkt = new Uint8Array(1 + rem.length + 2 + tBytes.length);
      let o = 0;
      pkt[o++] = 0xa2; // UNSUBSCRIBE
      pkt.set(rem, o); o += rem.length;
      pkt[o++] = (pid >> 8) & 0xff;
      pkt[o++] = pid & 0xff;
      pkt.set(tBytes, o);
      this._sendRaw(pkt);
    }

    _sendSubscribe(topic) {
      const pid = (this._pktId = (this._pktId % 65534) + 1);
      const tBytes = this._encodeStr(topic);
      const rem = this._encodeVarInt(2 + tBytes.length + 1);
      const pkt = new Uint8Array(1 + rem.length + 2 + tBytes.length + 1);
      let o = 0;
      pkt[o++] = 0x82; // SUBSCRIBE (QoS 1 header flags)
      pkt.set(rem, o); o += rem.length;
      pkt[o++] = (pid >> 8) & 0xff;
      pkt[o++] = pid & 0xff;
      pkt.set(tBytes, o); o += tBytes.length;
      pkt[o] = 0x00; // Requested QoS 0
      this._sendRaw(pkt);
    }

    publish(topic, jsonPayload) {
      if (!this.connected) return false;
      const tBytes = this._encodeStr(topic);
      const pBytes = this._enc.encode(jsonPayload);
      const rem = this._encodeVarInt(tBytes.length + pBytes.length);
      const pkt = new Uint8Array(1 + rem.length + tBytes.length + pBytes.length);
      let o = 0;
      pkt[o++] = 0x30; // PUBLISH QoS 0
      pkt.set(rem, o); o += rem.length;
      pkt.set(tBytes, o); o += tBytes.length;
      pkt.set(pBytes, o);
      return this._sendRaw(pkt);
    }

    _sendRaw(bytes) {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
      try {
        this.ws.send(bytes);
        return true;
      } catch (_) {
        return false;
      }
    }

    _parsePackets(buf, connectTimeout) {
      let i = 0;
      while (i < buf.length) {
        const header = buf[i++];
        const pktType = header >> 4;
        const qos = (header >> 1) & 0x03;

        // Decode Remaining Length
        let mult = 1;
        let remLen = 0;
        let byte = 0;
        do {
          if (i >= buf.length) return;
          byte = buf[i++];
          remLen += (byte & 0x7f) * mult;
          mult *= 128;
        } while ((byte & 0x80) !== 0);

        const end = i + remLen;
        if (end > buf.length) return;

        if (pktType === 2) {
          // CONNACK
          clearTimeout(connectTimeout);
          if (remLen >= 2 && buf[i + 1] === 0) {
            this.connected = true;
            for (const t of this.subscriptions) this._sendSubscribe(t);
            this._stopPing();
            this._pingTimer = setInterval(() => {
              this._sendRaw(new Uint8Array([0xc0, 0x00])); // PINGREQ
            }, 25000);
            if (this.onStateChange) this.onStateChange(true);
          }
        } else if (pktType === 3) {
          // PUBLISH
          if (i + 2 <= end) {
            const tLen = (buf[i] << 8) | buf[i + 1];
            const tStart = i + 2;
            const tEnd = tStart + tLen;
            if (tEnd <= end) {
              const topic = this._dec.decode(buf.subarray(tStart, tEnd));
              const pStart = qos > 0 ? tEnd + 2 : tEnd;
              const payload = this._dec.decode(buf.subarray(pStart, end));
              if (this.onMessage) this.onMessage(topic, payload);
            }
          }
        }
        i = end;
      }
    }

    close() {
      this.closed = true;
      this._cleanupSocket();
    }
  }

  /**
   * Simple deterministic hash (FNV-1a 64-bit hex) so public IP is never exposed.
   */
  function hashNetworkKey(str) {
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b9;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= c + i;
      h2 = Math.imul(h2, 0x85ebca6b);
    }
    return ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')).slice(0, 12);
  }

  class MultiplayerArena {
    constructor(callbacks = {}) {
      this.peerId = 'p_' + Math.random().toString(36).slice(2, 9);
      this.playerName = 'Joueur ' + this.peerId.slice(2, 5).toUpperCase();
      this.playerColor = PLAYER_COLORS[Math.floor(Math.random() * PLAYER_COLORS.length)];

      // Network & Arena state
      this.lanKey = 'local'; // Auto-detected same-network hash or custom room code
      this.customRoom = '';  // Empty = auto-detect same Wi-Fi/LAN
      this.inArena = false;  // True only when user clicked "Rejoindre le réseau local"
      this.brokerConnected = false;

      // Peers on the same network: peerId -> { peerId, name, color, inArena, lastSeen, via }
      this.discoveredPeers = new Map();
      // Remote robots currently in the LAN arena: key -> { id, peerId, name, accentColor, physics, target, mbState, lastSeen }
      this.remoteRobots = new Map();

      // Deduplicate radio packets that may arrive via both BroadcastChannel and MQTT
      this._seenRadioIds = new Map();
      this._radioSeq = 0;

      // Callbacks
      this.onRemoteRadio = callbacks.onRemoteRadio || null;
      this.onStatusChange = callbacks.onStatusChange || null;
      this.onRemoteRobotRemoved = callbacks.onRemoteRobotRemoved || null;
      this.onRemoteTrackChange = callbacks.onRemoteTrackChange || null;

      this._lastBroadcastMs = 0;
      this._bc = null;
      this._mqtt = null;

      // Start background same-network discovery immediately
      this._initDiscovery();

      // Periodic presence heartbeat & stale peer cleanup
      this._heartbeatTimer = setInterval(() => this._sendPresence(), 2200);
      this._pruneTimer = setInterval(() => this._pruneStalePeers(), 1500);

      if (typeof global.addEventListener === 'function') {
        global.addEventListener('beforeunload', () => this._sendBye());
      }
    }

    async _initDiscovery() {
      // 1. Instant same-PC / multi-tab discovery via BroadcastChannel
      this._openBroadcastChannel('auto');

      // 2. Auto-detect shared public IP (same Wi-Fi / school LAN / home box)
      let netKey = 'lan_fallback';
      try {
        const ip = await this._fetchPublicIp();
        if (ip) netKey = 'lan_' + hashNetworkKey('maqueen-studio-3d-v2:' + ip);
      } catch (_) {}

      if (!this.customRoom) {
        this.lanKey = netKey;
      }

      // 3. Connect lightweight MQTT-over-WSS client for cross-PC LAN discovery & sync
      this._mqtt = new MiniMqttClient(
        BROKER_URLS,
        (topic, payload) => this._onMqttMessage(topic, payload),
        (connected) => {
          this.brokerConnected = connected;
          if (connected) {
            this._resubscribeMqtt();
            this._sendPresence();
          }
          this._notifyStatus();
        }
      );
      this._resubscribeMqtt();
      this._mqtt.connect();
      this._sendPresence();
      this._notifyStatus();
    }

    async _fetchPublicIp() {
      const endpoints = [
        'https://api.ipify.org?format=json',
        'https://api64.ipify.org?format=json'
      ];
      for (const url of endpoints) {
        try {
          const ctrl = new AbortController();
          const tid = setTimeout(() => ctrl.abort(), 3500);
          const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
          clearTimeout(tid);
          if (res.ok) {
            const data = await res.json();
            if (data && data.ip) return String(data.ip).trim();
          }
        } catch (_) {}
      }
      return null;
    }

    _openBroadcastChannel(suffix) {
      if (this._bc) {
        try { this._bc.close(); } catch (_) {}
        this._bc = null;
      }
      if (typeof BroadcastChannel !== 'undefined') {
        this._bc = new BroadcastChannel(`maqueen-studio-3d:v2:${suffix}`);
        this._bc.onmessage = (ev) => this._handleIncoming(ev.data, 'local');
      }
    }

    _topicPresence() {
      return `maqueen3d/v2/${this.lanKey}/presence`;
    }

    _topicArena() {
      return `maqueen3d/v2/${this.lanKey}/arena`;
    }

    _resubscribeMqtt() {
      if (!this._mqtt) return;
      for (const t of Array.from(this._mqtt.subscriptions)) {
        this._mqtt.unsubscribe(t);
      }
      this._mqtt.subscribe(this._topicPresence());
      if (this.inArena) {
        this._mqtt.subscribe(this._topicArena());
      }
    }

    setPlayerName(name) {
      const clean = String(name || '').trim().slice(0, 20);
      if (clean) {
        this.playerName = clean;
        this._sendPresence();
        this._notifyStatus();
      }
    }

    /**
     * Switch to a custom room code (e.g., playing across different Wi-Fi/4G networks)
     * or pass empty string to return to automatic same-network LAN discovery.
     */
    setCustomRoom(roomCode) {
      const clean = String(roomCode || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 20);
      this._sendBye();
      this.discoveredPeers.clear();
      this._clearAllRemoteRobots();

      if (clean) {
        this.customRoom = clean;
        this.lanKey = 'room_' + hashNetworkKey('maqueen-room-v2:' + clean);
        this._openBroadcastChannel(clean);
      } else {
        this.customRoom = '';
        this._openBroadcastChannel('auto');
        this._fetchPublicIp().then((ip) => {
          if (!this.customRoom && ip) {
            this.lanKey = 'lan_' + hashNetworkKey('maqueen-studio-3d-v2:' + ip);
            this._resubscribeMqtt();
            this._sendPresence();
          }
        }).catch(() => {});
      }

      this._resubscribeMqtt();
      this._sendPresence();
      this._notifyStatus();
    }

    /**
     * Enter the shared LAN Arena (split-screen / shared 3D combat & testing mode).
     */
    enterArena() {
      if (this.inArena) return;
      this.inArena = true;
      if (this._mqtt) {
        this._mqtt.subscribe(this._topicArena());
      }
      this._sendPresence();
      this._sendArena({
        type: 'arena-join',
        peerId: this.peerId,
        name: this.playerName,
        color: this.playerColor
      });
      this._notifyStatus();
    }

    /**
     * Leave the shared LAN Arena and return to solo mode.
     * Background LAN discovery stays active so the user can rejoin anytime.
     */
    leaveArena() {
      if (!this.inArena) return;
      this._sendArena({ type: 'arena-leave', peerId: this.peerId });
      this.inArena = false;
      if (this._mqtt) {
        this._mqtt.unsubscribe(this._topicArena());
      }
      this._clearAllRemoteRobots();
      this._sendPresence();
      this._notifyStatus();
    }

    _clearAllRemoteRobots() {
      for (const key of Array.from(this.remoteRobots.keys())) {
        this.remoteRobots.delete(key);
        if (this.onRemoteRobotRemoved) this.onRemoteRobotRemoved(key);
      }
    }

    _sendPresence() {
      const msg = {
        type: 'presence',
        peerId: this.peerId,
        name: this.playerName,
        color: this.playerColor,
        inArena: this.inArena
      };
      if (this._bc) {
        try { this._bc.postMessage(msg); } catch (_) {}
      }
      if (this._mqtt && this._mqtt.connected) {
        this._mqtt.publish(this._topicPresence(), JSON.stringify(msg));
      }
      if (this.inArena && performance.now() - this._lastBroadcastMs > 250) {
        this.broadcastLocalRobots(null, true);
      }
    }

    _sendBye() {
      const msg = { type: 'bye', peerId: this.peerId };
      if (this._bc) {
        try { this._bc.postMessage(msg); } catch (_) {}
      }
      if (this._mqtt && this._mqtt.connected) {
        this._mqtt.publish(this._topicPresence(), JSON.stringify(msg));
        if (this.inArena) {
          this._mqtt.publish(this._topicArena(), JSON.stringify(msg));
        }
      }
    }

    _sendArena(payload) {
      if (!this.inArena) return;
      if (this._bc) {
        try { this._bc.postMessage(payload); } catch (_) {}
      }
      if (this._mqtt && this._mqtt.connected) {
        this._mqtt.publish(this._topicArena(), JSON.stringify(payload));
      }
    }

    /**
     * Broadcast local robots' 3D poses at ~25 Hz when in LAN Arena mode.
     */
    broadcastLocalRobots(robotBoards, force = false) {
      if (robotBoards) this._lastLocalRobotBoards = robotBoards;
      if (!this.inArena) return;
      const boards = robotBoards || this._lastLocalRobotBoards;
      if (!boards || !boards.length) return;

      const now = performance.now();
      if (!force && now - this._lastBroadcastMs < 40) return;
      this._lastBroadcastMs = now;

      const list = [];
      for (const b of boards) {
        if (!b.physics) continue;
        const p = b.physics;
        list.push({
          boardId: b.id,
          name: `${this.playerName} · ${b.name}`,
          accentColor: this.playerColor,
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

      this._sendArena({
        type: 'robots',
        peerId: this.peerId,
        robots: list
      });
    }

    /**
     * Forward a local micro:bit radio packet to other players in the LAN Arena.
     */
    broadcastRadioPacket(sender, packet) {
      if (!this.inArena) return;
      const seqId = `${this.peerId}:${++this._radioSeq}`;
      this._sendArena({
        type: 'radio',
        seqId,
        peerId: this.peerId,
        fromName: `${this.playerName} (${sender.name})`,
        group: sender.radioGroup,
        power: sender.radioPower,
        packet
      });
    }

    /**
     * Broadcast a preset track switch so players in the LAN Arena fight on the same track.
     */
    broadcastTrackPreset(trackId) {
      if (!this.inArena || !trackId) return;
      this._sendArena({
        type: 'track',
        peerId: this.peerId,
        trackId
      });
    }

    /**
     * Compute a deterministic non-overlapping spawn slot index (0, 1, 2...)
     * among all peers currently in the LAN Arena.
     */
    getArenaSlotIndex() {
      if (!this.inArena) return 0;
      const ids = [this.peerId];
      for (const [pid, info] of this.discoveredPeers.entries()) {
        if (info.inArena) ids.push(pid);
      }
      ids.sort();
      return Math.max(0, ids.indexOf(this.peerId));
    }

    _onMqttMessage(_topic, payload) {
      try {
        const msg = JSON.parse(payload);
        this._handleIncoming(msg, 'lan');
      } catch (_) {}
    }

    _handleIncoming(msg, via) {
      if (!msg || typeof msg !== 'object') return;
      if (msg.peerId === this.peerId) return;

      const now = performance.now();

      if (msg.type === 'presence') {
        const prev = this.discoveredPeers.get(msg.peerId);
        const changed = !prev || prev.inArena !== !!msg.inArena || prev.name !== msg.name;
        this.discoveredPeers.set(msg.peerId, {
          peerId: msg.peerId,
          name: msg.name || 'Autre PC',
          color: msg.color || 0xec4899,
          inArena: !!msg.inArena,
          lastSeen: now,
          via: via || 'lan'
        });
        // Reply immediately when a brand-new peer appears so both sides see each other in <200ms
        if (!prev) {
          this._sendPresence();
        }
        if (changed) this._notifyStatus();
        return;
      }

      if (msg.type === 'bye') {
        this.discoveredPeers.delete(msg.peerId);
        this._removePeerRobots(msg.peerId);
        this._notifyStatus();
        return;
      }

      // All messages below only apply while we are inside the LAN Arena
      if (!this.inArena) return;

      if (msg.type === 'arena-join') {
        this.discoveredPeers.set(msg.peerId, {
          peerId: msg.peerId,
          name: msg.name || 'Autre PC',
          color: msg.color || 0xec4899,
          inArena: true,
          lastSeen: now,
          via: via || 'lan'
        });
        this.broadcastLocalRobots(null, true);
        this._notifyStatus();
        return;
      }

      if (msg.type === 'arena-leave') {
        const p = this.discoveredPeers.get(msg.peerId);
        if (p) p.inArena = false;
        this._removePeerRobots(msg.peerId);
        this._notifyStatus();
        return;
      }

      if (msg.type === 'track' && msg.trackId && this.onRemoteTrackChange) {
        this.onRemoteTrackChange(msg.trackId);
        return;
      }

      if (msg.type === 'robots' && Array.isArray(msg.robots)) {
        const prevRemoteCount = this.remoteRobots.size;
        let statusChanged = false;
        const existingPeer = this.discoveredPeers.get(msg.peerId);
        if (!existingPeer) {
          this.discoveredPeers.set(msg.peerId, {
            peerId: msg.peerId,
            name: 'Joueur LAN',
            color: (msg.robots[0] && msg.robots[0].accentColor) || 0xec4899,
            inArena: true,
            lastSeen: now,
            via: via || 'lan'
          });
          statusChanged = true;
        } else {
          existingPeer.lastSeen = now;
          if (!existingPeer.inArena) {
            existingPeer.inArena = true;
            statusChanged = true;
          }
        }

        const activeKeys = new Set();
        for (const r of msg.robots) {
          const key = `net_${msg.peerId}_${r.boardId}`;
          activeKeys.add(key);
          const existing = this.remoteRobots.get(key);
          const mbState = { leds: r.leds ? new Uint8Array(r.leds) : new Uint8Array(25) };

          if (!existing) {
            const physLike = {
              x: r.x, z: r.z, theta: r.theta, vx: r.vx || 0, vz: r.vz || 0,
              pitch: r.pitch || 0, roll: r.roll || 0,
              wheelAngleL: r.wheelAngleL || 0, wheelAngleR: r.wheelAngleR || 0,
              mass: r.mass || 0.1275,
              ledLeft: !!r.ledLeft, ledRight: !!r.ledRight,
              irLeft: r.irLeft ?? 1, irRight: r.irRight ?? 1,
              neopixels: r.neopixels || [0, 0, 0, 0],
              servo1: r.servo1 ?? 90, servo2: r.servo2 ?? 90,
              ultrasonicCm: 500, ultrasonicHitPoint: null
            };
            this.remoteRobots.set(key, {
              id: key,
              peerId: msg.peerId,
              name: r.name || 'Robot distant',
              accentColor: r.accentColor || 0xec4899,
              physics: physLike,
              target: { x: r.x, z: r.z, theta: r.theta, vx: r.vx || 0, vz: r.vz || 0 },
              mbState,
              lastSeen: now
            });
          } else {
            existing.name = r.name || existing.name;
            existing.accentColor = r.accentColor || existing.accentColor;
            existing.target = { x: r.x, z: r.z, theta: r.theta, vx: r.vx || 0, vz: r.vz || 0 };
            existing.mbState = mbState;
            existing.lastSeen = now;
            Object.assign(existing.physics, {
              vx: r.vx || 0,
              vz: r.vz || 0,
              pitch: r.pitch || 0,
              roll: r.roll || 0,
              wheelAngleL: r.wheelAngleL || 0,
              wheelAngleR: r.wheelAngleR || 0,
              mass: r.mass || 0.1275,
              ledLeft: !!r.ledLeft,
              ledRight: !!r.ledRight,
              irLeft: r.irLeft ?? 1,
              irRight: r.irRight ?? 1,
              neopixels: r.neopixels || [0, 0, 0, 0],
              servo1: r.servo1 ?? 90,
              servo2: r.servo2 ?? 90
            });
          }
        }

        // Remove robots that disappeared from this peer
        for (const [key, r] of this.remoteRobots.entries()) {
          if (r.peerId === msg.peerId && !activeKeys.has(key)) {
            this.remoteRobots.delete(key);
            if (this.onRemoteRobotRemoved) this.onRemoteRobotRemoved(key);
          }
        }
        if (statusChanged || this.remoteRobots.size !== prevRemoteCount) {
          this._notifyStatus();
        }
        return;
      }

      if (msg.type === 'radio' && msg.packet && this.onRemoteRadio) {
        if (msg.seqId) {
          if (this._seenRadioIds.has(msg.seqId)) return;
          this._seenRadioIds.set(msg.seqId, now);
          if (this._seenRadioIds.size > 200) {
            for (const [k, ts] of this._seenRadioIds.entries()) {
              if (now - ts > 4000) this._seenRadioIds.delete(k);
            }
          }
        }
        this.onRemoteRadio(msg);
      }
    }

    /**
     * Smoothly interpolate remote robot poses at 60 FPS for jitter-free combat.
     */
    stepInterpolation(dt) {
      if (!this.inArena || this.remoteRobots.size === 0) return;
      const alpha = Math.min(1, dt * 18);
      for (const r of this.remoteRobots.values()) {
        if (!r.target || !r.physics) continue;
        const p = r.physics;
        const t = r.target;
        const distSq = (t.x - p.x) ** 2 + (t.z - p.z) ** 2;
        if (distSq > 0.16) {
          // Teleport/reset -> snap immediately
          p.x = t.x;
          p.z = t.z;
          p.theta = t.theta;
        } else {
          p.x += (t.x - p.x) * alpha;
          p.z += (t.z - p.z) * alpha;
          let dTheta = t.theta - p.theta;
          while (dTheta > Math.PI) dTheta -= Math.PI * 2;
          while (dTheta < -Math.PI) dTheta += Math.PI * 2;
          p.theta += dTheta * alpha;
        }
      }
    }

    _removePeerRobots(peerId) {
      for (const [key, r] of this.remoteRobots.entries()) {
        if (r.peerId === peerId) {
          this.remoteRobots.delete(key);
          if (this.onRemoteRobotRemoved) this.onRemoteRobotRemoved(key);
        }
      }
    }

    _pruneStalePeers() {
      const now = performance.now();
      let changed = false;
      for (const [pid, info] of this.discoveredPeers.entries()) {
        if (now - info.lastSeen > 7000) {
          this.discoveredPeers.delete(pid);
          this._removePeerRobots(pid);
          changed = true;
        }
      }
      if (changed) this._notifyStatus();
    }

    getRemoteRenderList() {
      if (!this.inArena) return [];
      return Array.from(this.remoteRobots.values());
    }

    getRemotePhysicsList() {
      if (!this.inArena) return [];
      return Array.from(this.remoteRobots.values()).map(r => r.physics);
    }

    getStatus() {
      const peersList = Array.from(this.discoveredPeers.values());
      const arenaPeerCount = peersList.filter(p => p.inArena).length;
      return {
        inArena: this.inArena,
        brokerConnected: this.brokerConnected,
        customRoom: this.customRoom,
        playerName: this.playerName,
        playerColor: this.playerColor,
        discoveredCount: peersList.length,
        arenaPeerCount,
        remoteRobotCount: this.remoteRobots.size,
        peers: peersList
      };
    }

    _notifyStatus() {
      if (this.onStatusChange) this.onStatusChange(this.getStatus());
    }
  }

  global.MultiplayerArena = MultiplayerArena;
})(window);
